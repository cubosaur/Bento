import { addDays, toIso } from './dates';

/* The file of a Google calendar (iCal): which of its events fall on some days, with repeats, changed
 * and deleted repeats, and time zones. The page and the server share this file; ical.js reads the
 * text, and whoever calls brings it. */

export type ICAL = typeof import('ical.js').default;
export type IcalEvent = InstanceType<ICAL['Event']>;
type IcalTime = InstanceType<ICAL['Time']>;

/** A repeat is followed for at most this many times (ten years of a daily event). */
const MAX_REPEATS = 4000;

/** An event (or one of its repeats) on one of its days. */
export interface FeedEvent {
  /** Which event and which repeat of it. */
  key: string;
  /** The id of the event in Google, the same for all its repeats. */
  uid: string;
  day: string;
  /** Minutes from midnight; null: all day. */
  start: number | null;
  end: number | null;
  title: string;
  location: string;
}

/** What the clock of the person says at a moment. The page has the clock of its device; the server
 *  is told a time zone (`clockOf`). */
export type Clock = (at: Date) => { day: string; min: number };
export const deviceClock: Clock = (at) => ({ day: toIso(at), min: at.getHours() * 60 + at.getMinutes() });

/** The clock of a time zone (by its name in the list of IANA); null: this is none, or it is not known here. */
export function clockOf(zone: string): Clock | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return (at) => {
      const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
      return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
    };
  } catch {
    return null;
  }
}

/** The events of a file; the changed days of a repeating event belong to it. */
export function parseFeed(ICAL: ICAL, text: string): IcalEvent[] {
  const root = new ICAL.Component(ICAL.parse(text));
  // The time zones the file names: without them a time in another zone would be read as local.
  for (const zone of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone);
  const all = root
    .getAllSubcomponents('vevent')
    .filter((v) => String(v.getFirstPropertyValue('status') ?? '').toUpperCase() !== 'CANCELLED')
    // (By itself ical.js gives every event the changed days of all the others, and looks through the
    // whole file for each: they are given to their own event below.)
    .map((v) => new ICAL.Event(v, { strictExceptions: true, exceptions: [] }));
  const masters = new Map<string, IcalEvent>();
  for (const e of all) if (!e.isRecurrenceException()) masters.set(e.uid, e);
  const out = [...masters.values()];
  // One changed day of a repeating event belongs to that event; without it, it stands alone.
  for (const e of all) {
    if (!e.isRecurrenceException()) continue;
    const master = masters.get(e.uid);
    if (master) master.relateException(e);
    else out.push(e);
  }
  return out;
}

/** The file without the events that are nowhere near the days from..to: most of a long calendar is
 *  years ago, and reading it is the slow part. */
export function near(text: string, from: string, to: string): string {
  const [lo, hi] = [addDays(from, -2), addDays(to, 2)].map((d) => d.replaceAll('-', ''));
  const day = (block: string, name: string) => block.match(new RegExp(`^${name}[^:\\r\\n]*:(\\d{8})`, 'm'))?.[1];
  const [head, ...blocks] = text.split(/^BEGIN:VEVENT\r?$/m);
  const kept = blocks.filter((b) => {
    const start = day(b, 'DTSTART');
    if (!start) return true;
    const again = b.match(/^RRULE:.*$/m)?.[0];
    if (again) return start <= hi && (again.match(/UNTIL=(\d{8})/)?.[1] ?? hi) >= lo;
    // (A changed day of a repeat, and what repeats on given days: read with their event.)
    if (/^(RECURRENCE-ID|RDATE)/m.test(b)) return true;
    return start <= hi && (/^DURATION/m.test(b) || (day(b, 'DTEND') ?? start) >= lo);
  });
  // (What stands after the last event, such as a time zone or the end of the file, stays.)
  const tail = blocks.length && !kept.includes(blocks.at(-1)!) ? (blocks.at(-1)!.split(/^END:VEVENT\r?$/m)[1] ?? '') : '';
  return [head, ...kept].join('BEGIN:VEVENT') + tail.replace(/^\r?\n/, '');
}

const dayOf = (t: IcalTime) => `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;

/** When a time is for the person. One without a zone is the same on every clock. */
const wall = (t: IcalTime, clock: Clock) => (t.zone?.tzid === 'floating' ? { day: dayOf(t), min: t.hour * 60 + t.minute } : clock(t.toJSDate()));

/** One event (or one time of a repeating event) as the events Bento shows: one for each of its days from..to. */
function pieces(uid: string, key: string, title: string, location: string, start: IcalTime, end: IcalTime, from: string, to: string, clock: Clock, out: FeedEvent[]): void {
  const base = { key, uid, title: title || '(no title)', location };
  if (start.isDate) {
    // All day: the last day is the day before DTEND.
    const first = dayOf(start);
    let last = addDays(dayOf(end), -1);
    if (last < first) last = first;
    for (let day = first < from ? from : first; day <= last && day <= to; day = addDays(day, 1)) out.push({ ...base, day, start: null, end: null });
    return;
  }
  const a = wall(start, clock);
  const b = wall(end, clock);
  // An event that ends at midnight is not on the day that begins then.
  let last = b.min === 0 && b.day > a.day ? addDays(b.day, -1) : b.day;
  if (last < a.day) last = a.day;
  for (let day = a.day < from ? from : a.day; day <= last && day <= to; day = addDays(day, 1)) {
    const startMin = day === a.day ? a.min : 0;
    const endMin = day === b.day ? b.min : 1440;
    out.push({ ...base, day, start: startMin, end: Math.max(startMin, endMin) });
  }
}

/** The events of a file on the days from..to. */
export function feedEvents(events: IcalEvent[], from: string, to: string, clock: Clock = deviceClock): FeedEvent[] {
  const out: FeedEvent[] = [];
  // A little more than the days asked for: an event can start the day before in its own zone.
  const fromMs = new Date(`${addDays(from, -1)}T00:00:00`).getTime();
  const toMs = new Date(`${addDays(to, 2)}T00:00:00`).getTime();
  for (const e of events) {
    try {
      if (!e.startDate) continue;
      if (!e.isRecurring()) {
        const end = e.endDate ?? e.startDate;
        if (e.startDate.toJSDate().getTime() > toMs || end.toJSDate().getTime() < fromMs) continue;
        pieces(e.uid, e.uid, e.summary, e.location ?? '', e.startDate, end, from, to, clock, out);
        continue;
      }
      if (e.startDate.toJSDate().getTime() > toMs) continue;
      const seenExceptions = new Set<IcalEvent>();
      const it = e.iterator();
      for (let n = 0; n < MAX_REPEATS; n++) {
        const next = it.next();
        if (!next) break;
        const at = next.toJSDate().getTime();
        if (at > toMs) break;
        const occ = e.getOccurrenceDetails(next);
        if (occ.item !== e) seenExceptions.add(occ.item);
        if (occ.endDate.toJSDate().getTime() < fromMs && occ.startDate.toJSDate().getTime() < fromMs) continue;
        pieces(e.uid, `${e.uid}:${at}`, occ.item.summary, occ.item.location ?? '', occ.startDate, occ.endDate, from, to, clock, out);
      }
      // Recurrence exceptions moved earlier from after `toMs` (not reached by the loop above).
      for (const ex of Object.values(e.exceptions ?? {})) {
        if (seenExceptions.has(ex) || !ex.startDate) continue;
        const end = ex.endDate ?? ex.startDate;
        if (ex.startDate.toJSDate().getTime() > toMs || end.toJSDate().getTime() < fromMs) continue;
        const at = (ex.recurrenceId ?? ex.startDate).toJSDate().getTime();
        pieces(e.uid, `${e.uid}:${at}`, ex.summary, ex.location ?? '', ex.startDate, end, from, to, clock, out);
      }
    } catch {
      /* one event that cannot be read does not hide the others */
    }
  }
  return out;
}
