import { useEffect, useMemo } from 'react';
import { api, ApiError, type CalendarLink, type CalEvent, type Role } from '../../lib/api';
import { own as owns, queue } from '../../lib/outbox';
import { Signal, useSignal } from '../../lib/signal';
import { bootList, bootSignal } from '../../lib/boot';
import { learnRole, learnTag } from '../../lib/tagMemory';
import { tagHolder } from '../../lib/tags';
import { copyDelete, copyGet, copyPut } from '../../lib/store';
import { remember } from '../../lib/undo';
import { feedEvents, parseFeed, type ICAL, type IcalEvent } from '../../../shared/ical';

/* Google Calendar in Bento (version 1.8: reading only).
 *
 * A calendar is linked by its "secret address in iCal format" (Settings). The Worker keeps the
 * address and gives its file (GET /api/calendars/<id>/feed); this page reads the file with
 * ical.js, works out which events fall on the days it shows (repeats, changed and deleted
 * repeats, time zones), and reads the file again every two minutes while Bento is in view.
 * Nothing of Google is stored in the database but the ids of the events that got a tag of their
 * own here (eventTags), and nothing is written back to Google. */

/** The linked calendars (from /api/boot, and changed in Settings). */
export const calendars = new Signal<CalendarLink[]>([]);
/** The tags the person gave to events of Google calendars: the id of the event in Google (the
 *  same for all its repeats) -> the id of a tag. Without one, an event has the tag of its
 *  calendar. From /api/boot, and changed here (the mark of an event). */
export const eventTags = new Signal<Record<string, string>>({});
/** How the person takes part in events of Google calendars (version 1.24), by the id of the
 *  event in Google, as the tags above. */
export const eventRoles = new Signal<Record<string, Role>>({});
/** Goes up when the events of a calendar were read again. */
export const feedVersion = new Signal(0);
/** When the calendars were last read, and what went wrong (null: nothing). */
export const feedState = new Signal<{ at: number | null; error: string | null }>({ at: null, error: null });

/** The Calendar plugin is on (index.tsx: start). While it is off the files of the linked
 *  calendars are not read; the links themselves stay as they are. */
let live = false;
export function calendarsLive(on: boolean): void {
  live = on;
  if (on && calendars.value.length) void readCalendars();
}

/** The file is read again this often while Bento is in view. */
const EVERY_MS = 2 * 60 * 1000;

interface Feed {
  /** The file without its time stamps: the same text means nothing changed. */
  text: string;
  events: IcalEvent[];
}

const feeds = new Map<string, Feed>();
/** The events of the days asked for last, for each calendar: "<from>|<to>" → events. */
const cache = new Map<string, Map<string, CalEvent[]>>();
/** ical.js is loaded with the first file: a page without a linked calendar does not carry it. */
let ical: Promise<ICAL> | null = null;
let reading: Promise<void> | null = null;
let timer = 0;
/** The files of the copy on this device (lib/store.ts) were put on the page. */
let copyShown = false;

/** DTSTAMP is the time Google made the file: it changes on every read. Without it, the same
 *  text means that nothing changed. */
const stamped = (raw: string) => raw.replace(/^DTSTAMP:.*\r?\n/gm, '');

/** Read the files of all linked calendars again. Many calls at once: one read. */
export function readCalendars(): Promise<void> {
  // The Calendar plugin is off: nothing is read from Google.
  if (!live) return Promise.resolve();
  if (reading) return reading;
  const links = calendars.value;
  if (!links.length) {
    feeds.clear();
    cache.clear();
    return Promise.resolve();
  }
  reading = (async () => {
    let error: string | null = null;
    let changed = false;
    for (const id of [...feeds.keys()]) if (!links.some((l) => l.id === id)) changed = feeds.delete(id) || changed;
    // The files are asked for at once, while ical.js loads.
    const answers = links.map((link) =>
      api.calendarFeed(link.id).then(
        (raw) => ({ raw, err: null }),
        (err: unknown) => ({ raw: null, err }),
      ),
    );
    const ICAL = await (ical ??= import('ical.js').then((m) => m.default));
    // The first time: the files as this device last saw them show until Google answers.
    if (!copyShown) {
      copyShown = true;
      let shown = false;
      await Promise.all(
        links.map(async (link) => {
          const raw = await copyGet<string>(`feed:${link.id}`);
          if (!raw || feeds.has(link.id)) return;
          try {
            feeds.set(link.id, { text: stamped(raw), events: parseFeed(ICAL, raw) });
            shown = true;
          } catch {
            /* a copy that cannot be read: Google gives the file anyway */
          }
        }),
      );
      if (shown) {
        cache.clear();
        feedVersion.set(feedVersion.value + 1);
      }
    }
    await Promise.all(
      links.map(async (link, n) => {
        const { raw, err } = await answers[n];
        try {
          if (raw === null) throw err;
          const text = stamped(raw);
          if (feeds.get(link.id)?.text === text) return;
          feeds.set(link.id, { text, events: parseFeed(ICAL, raw) });
          copyPut(`feed:${link.id}`, raw);
          changed = true;
        } catch (e) {
          error = `${link.name}: ${e instanceof ApiError ? e.message : 'could not be read'}`;
        }
      }),
    );
    if (changed) {
      cache.clear();
      feedVersion.set(feedVersion.value + 1);
    }
    feedState.set({ at: Date.now(), error });
  })().finally(() => {
    reading = null;
  });
  return reading;
}

/** Start reading the linked calendars, and keep them fresh while Bento is in view. */
export function initCalendars(links: CalendarLink[]): void {
  const same = JSON.stringify(calendars.value) === JSON.stringify(links);
  if (!same) calendars.set(links);
  if (timer) {
    // The second call of a start: the server has other calendars than the copy on this device.
    if (!same) {
      cache.clear();
      feedVersion.set(feedVersion.value + 1);
      void readCalendars();
    }
    return;
  }
  const stale = () => document.visibilityState === 'visible' && calendars.value.length > 0 && Date.now() - (feedState.value.at ?? 0) > EVERY_MS / 2;
  timer = window.setInterval(() => document.visibilityState === 'visible' && calendars.value.length > 0 && void readCalendars(), EVERY_MS);
  document.addEventListener('visibilitychange', () => stale() && void readCalendars());
  window.addEventListener('focus', () => stale() && void readCalendars());
  if (links.length) void readCalendars();
}

export const calendarActions = {
  /** Link a calendar by its secret iCal address. Throws an ApiError with the reason. */
  async add(url: string): Promise<void> {
    const link = await api.addCalendar(url);
    calendars.set([...calendars.value, link]);
    await readCalendars();
  },
  /** The tag gives the events of the calendar their colour. */
  setTag(id: string, tagId: string | null): void {
    calendars.set(calendars.value.map((l) => (l.id === id ? { ...l, tagId } : l)));
    cache.clear();
    feedVersion.set(feedVersion.value + 1);
    // Saved as every change (the save dot, a try again, closing waits for it); until 1.76 a
    // save that failed was lost without a word.
    void queue(`calendar:${id}`, { path: `/api/calendars/${id}`, body: { tagId } });
  },
  /** The tag of one event of a Google calendar, for all its repeats (null: the tag of its calendar again). */
  setEventTag(uid: string, tagId: string | null, title?: string): void {
    if (title) learnTag(title, tagId);
    const was = eventTags.value[uid] ?? null;
    if (was !== tagId) remember('tag', [`event:${uid}`], () => calendarActions.setEventTag(uid, was), () => calendarActions.setEventTag(uid, tagId));
    const next = { ...eventTags.value };
    if (tagId) next[uid] = tagId;
    else delete next[uid];
    const before = { tags: eventTags.value };
    eventTags.set(next);
    void queue('map:eventTags', { path: '/api/event-tags', body: { tags: next }, before, both: ['tags'] });
  },
  /** How the person takes part in one event of a Google calendar, for all its repeats (null: not said). */
  setEventRole(uid: string, role: Role | null, title?: string): void {
    if (title) learnRole(title, role);
    const was = (eventRoles.value[uid] as Role | undefined) ?? null;
    if (was !== (role === 'none' ? null : role)) remember('participation', [`event:${uid}`], () => calendarActions.setEventRole(uid, was), () => calendarActions.setEventRole(uid, role));
    const next = { ...eventRoles.value };
    // (N/A is no role kept: the event shows none.)
    if (role && role !== 'none') next[uid] = role;
    else delete next[uid];
    const before = { roles: eventRoles.value };
    eventRoles.set(next);
    void queue('map:eventRoles', { path: '/api/event-roles', body: { roles: next }, before, both: ['roles'] });
  },
  async remove(id: string): Promise<void> {
    await api.deleteCalendar(id);
    calendars.set(calendars.value.filter((l) => l.id !== id));
    feeds.delete(id);
    copyDelete(`feed:${id}`);
    cache.clear();
    feedVersion.set(feedVersion.value + 1);
  },
};

// The linked calendars and what the person gave to their events: from the copy on this device
// at once, then from the server (lib/boot.ts).
bootList({ key: 'calendars', get: () => calendars.value, set: initCalendars, watch: calendars.subscribe, unsaved: 'calendar:' });
bootSignal('eventTags', eventTags, { unsaved: 'map:eventTags' });
bootSignal('eventRoles', eventRoles, { unsaved: 'map:eventRoles' });
owns('map:eventTags', { apply: (_, v) => eventTags.set((v as { tags: Record<string, string> }).tags) });
owns('map:eventRoles', { apply: (_, v) => eventRoles.set((v as { roles: Record<string, Role> }).roles) });
owns('calendar:', { apply: (id, v) => calendars.set(calendars.value.map((l) => (l.id === id ? { ...l, tagId: (v as { tagId: string | null }).tagId } : l))) });

// A tag that is deleted (the Tags page): the calendars and the events of Google that had it have
// the tag above it, as on the server. Both lists are saved whole.
tagHolder({
  has: (ids) => calendars.value.some((c) => !!c.tagId && ids.has(c.tagId)) || Object.values(eventTags.value).some((t) => ids.has(t)),
  moved: (id, to) => {
    if (calendars.value.some((c) => c.tagId === id)) calendars.set(calendars.value.map((c) => (c.tagId === id ? { ...c, tagId: to } : c)));
    if (!Object.values(eventTags.value).includes(id)) return;
    const next: Record<string, string> = {};
    for (const [uid, t] of Object.entries(eventTags.value)) {
      if (t !== id) next[uid] = t;
      else if (to) next[uid] = to;
    }
    eventTags.set(next);
  },
});

function cachedEvents(link: CalendarLink, feed: Feed, from: string, to: string): CalEvent[] {
  const byRange = cache.get(link.id) ?? new Map<string, CalEvent[]>();
  cache.set(link.id, byRange);
  const key = `${from}|${to}`;
  let list = byRange.get(key);
  if (!list) {
    list = feedEvents(feed.events, from, to).map((e) => ({ ...e, id: `g:${link.id}:${e.key}:${e.day}`, tagId: link.tagId, repeat: 'none' as const, until: null, source: link.id }));
    if (byRange.size > 16) byRange.clear();
    byRange.set(key, list);
  }
  return list;
}

/** The events of the linked calendars on the days from..to, outside a component and with the
 *  tag of their calendar (reminders.ts, lib/widget.ts). */
export function googleEvents(from: string, to: string): CalEvent[] {
  const out: CalEvent[] = [];
  for (const link of calendars.value) {
    const feed = feeds.get(link.id);
    if (feed) out.push(...cachedEvents(link, feed, from, to));
  }
  return out.map((e) => own(e, eventTags.value, eventRoles.value));
}

/** An event of Google with the tag and the role the person gave it here. */
const own = (e: CalEvent, tags: Record<string, string>, roles: Record<string, Role>): CalEvent =>
  !e.uid || (!tags[e.uid] && !roles[e.uid]) ? e : { ...e, tagId: tags[e.uid] ?? e.tagId, role: roles[e.uid] ?? null };

/** The events of the linked Google calendars on the days from..to. They cannot be changed here. */
export function useGoogleEvents(from: string, to: string): CalEvent[] {
  const links = useSignal(calendars);
  const version = useSignal(feedVersion);
  const tags = useSignal(eventTags);
  const roles = useSignal(eventRoles);
  // ical.js is loaded with the first file; until then there is nothing to show.
  useEffect(() => {
    if (links.length && !feeds.size) void readCalendars();
  }, [links]);
  return useMemo(() => {
    void version;
    const out: CalEvent[] = [];
    for (const link of links) {
      const feed = feeds.get(link.id);
      if (!feed) continue;
      // An event with a tag of its own shows that one, not the tag of its calendar.
      for (const e of cachedEvents(link, feed, from, to)) out.push(own(e, tags, roles));
    }
    return out;
  }, [links, version, tags, roles, from, to]);
}
