/* What is private, for an agent: the journal and Health. They are closed to agents, with a PIN or
 * without one, until the person opens them for an hour (Settings, Agents; worker/index.ts,
 * "agentDoors"). The tools are there all the time and say so: an agent asks once for what it can do, and
 * would not hear of a new tool.
 *
 * An agent reads them, and may add to the journal. It never rewrites it, and what it added is not
 * in the list of changes, only that it did (agentWrite.ts). */

import { addDays, daysBetween } from '../shared/dates';
import { dayArg, get, line, many, say, sayDay, type Bento } from './agentKit';
import { done, words } from './agentSay';
import { type Tool, ToolError } from './mcp';

/** The most days of the journal in one answer that has no words to find, and of Health. */
const DAYS = 92;
const HEALTH_DAYS = 400;
/** The most days with the words one looks for, in one answer (the route gives one more). */
const FOUND = 100;
/** The most of one answer, in letters. */
const LONG = 60_000;
/** What an agent can add at once. */
const ADD_MOST = 20_000;

const NAMES = { journal: 'The journal', cycle: 'Health' } as const;
/** What to tell while it is closed. */
function mustBeOpen(bento: Bento, what: keyof typeof NAMES): void {
  if (!bento.open[what]) throw new ToolError(`${NAMES[what]} is closed to agents. The person can open it for an hour: Bento, Settings, Agents, "Private". Tell them, and ask again once they did. Never ask for a PIN.`);
}

/** Two months at a time: more is not given at once (worker/index.ts). */
async function inParts<T>(from: string, to: string, read: (a: string, b: string) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (let a = from; a <= to; a = addDays(a, 61)) out.push(await read(a, addDays(a, 60) < to ? addDays(a, 60) : to));
  return out;
}

async function journal(bento: Bento, args: Record<string, unknown>) {
  mustBeOpen(bento, 'journal');
  const { today } = bento;
  const find = words(args, 'text', 200)?.trim();
  const to = dayArg(args, 'to', today);
  const from = dayArg(args, 'from', find ? '2000-01-01' : addDays(to, -13));
  if (from > to) throw new ToolError('"from" must not be after "to".');
  type Days = { days: { day: string; body: string }[] };
  let days: Days['days'];
  let more = false;
  if (find) {
    ({ days } = await get<Days>(bento, `/api/journal?from=${from}&to=${to}&find=${encodeURIComponent(find)}`));
    more = days.length > FOUND;
    days = days.slice(0, FOUND);
  }
  else {
    if (daysBetween(from, to) >= DAYS) throw new ToolError(`At most ${DAYS} days in one answer: from ${from} that is up to ${addDays(from, DAYS - 1)}. To look further: give a "text" to find.`);
    days = (await inParts(from, to, (a, b) => get<Days>(bento, `/api/journal?from=${a}&to=${b}`))).flatMap((d) => d.days);
  }
  const where = find ? ` with "${line(find, 80)}"` : `, ${sayDay(from, to)} to ${sayDay(to)}`;
  if (!days.length) return say([`The journal has nothing${find ? ` with "${line(find, 80)}"` : ' on these days'}.`]);
  const out = [`# Journal${where}`, `${many(days.length, 'day')}${find ? ', the last first' : ''}.`];
  let used = 0;
  if (more) out.push(`More than ${FOUND} days have it: these are the last ones. For the ones before ask with "to": ${addDays(days.at(-1)!.day, -1)}.`);
  for (const d of days) {
    used += d.body.length;
    if (used > LONG && out.length > 2) {
      out.push('', find ? 'There is more: ask for fewer days with "from" and "to".' : `There is more: ask again with "from": ${d.day}.`);
      break;
    }
    out.push('', `## ${sayDay(d.day)}`, d.body.trim());
  }
  return say(out);
}

/** Days next to each other as one: "3–7 June 2026". */
function runs(days: string[]): string[] {
  const out: [string, string][] = [];
  for (const d of days) {
    const last = out.at(-1);
    if (last && addDays(last[1], 1) === d) last[1] = d;
    else out.push([d, d]);
  }
  return out.map(([a, b]) => (a === b ? sayDay(a) : `${sayDay(a, b)} to ${sayDay(b)} (${many(daysBetween(a, b) + 1, 'day')})`));
}

async function health(bento: Bento, args: Record<string, unknown>) {
  mustBeOpen(bento, 'cycle');
  if (args.text !== undefined) throw new ToolError('"text" is for the journal: Health has no words.');
  const { today } = bento;
  const to = dayArg(args, 'to', today);
  const from = dayArg(args, 'from', addDays(to, -180));
  if (from > to) throw new ToolError('"from" must not be after "to".');
  if (daysBetween(from, to) >= HEALTH_DAYS) throw new ToolError(`At most ${HEALTH_DAYS} days in one answer.`);
  interface Out { days: { day: string; period: boolean; migraine: boolean }[]; est: { next: string | null; cycle: number; period: number; own: boolean } | null }
  const [parts, set] = await Promise.all([inParts(from, to, (a, b) => get<Out>(bento, `/api/cycle?from=${a}&to=${b}&today=${today}`)), get<{ period: boolean; migraine: boolean }>(bento, '/api/cycle/state')]);
  const days = parts.flatMap((p) => p.days);
  const out = [`# Health, ${sayDay(from, to)} to ${sayDay(to)}`];
  if (set.period) {
    const list = runs(days.filter((d) => d.period).map((d) => d.day));
    out.push('', '## Period', ...(list.length ? list.map((l) => `- ${l}`) : ['None.']));
    const est = parts.at(-1)?.est;
    if (est) out.push(`Next one: ${est.next ? `likely ${sayDay(est.next)}` : 'not known'}. A cycle is ${many(est.cycle, 'day')}${est.own ? '' : ' (the usual one: too few are logged)'}, a period ${many(est.period, 'day')}. An estimate, no medical advice.`);
  }
  if (set.migraine) {
    const list = runs(days.filter((d) => d.migraine).map((d) => d.day));
    out.push('', '## Migraine', ...(list.length ? list.map((l) => `- ${l}`) : ['None.']));
  }
  return say(out);
}

export function privateTools(bento: Bento): Tool[] {
  const has = { journal: bento.on('journal'), health: bento.on('cycle') };
  const kinds = (Object.keys(has) as (keyof typeof has)[]).filter((k) => has[k]);
  const DATE = (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD).` });
  const out: Tool[] = [];
  if (kinds.length) {
    out.push({
      name: 'read_private',
      title: 'Journal and Health',
      description: `Reads the person's ${kinds.map((k) => (k === 'journal' ? 'journal' : 'Health (period and migraine days)')).join(' or ')}. Closed until the person opens it for an hour. Read only what the question needs.`,
      input: {
        type: 'object',
        properties: {
          what: { type: 'string', enum: kinds },
          from: DATE('The first day (none: two weeks of the journal, half a year of Health)'),
          to: DATE('The last day (none: today)'),
          ...(has.journal ? { text: { type: 'string', description: 'Of the journal: only the days with these words, of all time.' } } : {}),
        },
        required: ['what'],
        additionalProperties: false,
      },
      reads: true,
      run: async (args) => {
        if (args.what !== 'journal' && args.what !== 'health') throw new ToolError(`"what" is one of: ${kinds.join(', ')}.`);
        if (!has[args.what]) throw new ToolError('That plugin is off in Bento.');
        return args.what === 'journal' ? journal(bento, args) : health(bento, args);
      },
    });
  }
  if (has.journal && bento.mayChange) {
    out.push({
      name: 'add_to_journal',
      title: 'Add to the journal',
      description: 'Adds a text at the end of a day of the journal, in the words of the person. What is there already is never changed. Closed until the person opens the journal for an hour.',
      input: { type: 'object', properties: { text: { type: 'string', description: 'Plain text.' }, day: DATE('Which day (none: today)') }, required: ['text'], additionalProperties: false },
      reads: false,
      run: async (args) => {
        mustBeOpen(bento, 'journal');
        const text = words(args, 'text', ADD_MOST)!.replace(/\r\n?/g, '\n').trim();
        const day = dayArg(args, 'day', bento.today);
        if (day > bento.today) throw new ToolError('That day has not come yet.');
        const { days } = await get<{ days: { body: string }[] }>(bento, `/api/journal?from=${day}&to=${day}`);
        if ((days[0]?.body.length ?? 0) + text.length > 199_000) throw new ToolError('That day of the journal is full.');
        return done(bento, [{ kind: 'journal', id: day, name: `the journal of ${sayDay(day)}`, text }], [`Added to the journal of ${sayDay(day)}`]);
      },
    });
  }
  return out;
}
