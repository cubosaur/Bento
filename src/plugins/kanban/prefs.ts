import { hasKept, syncedFields } from '../../lib/prefs';
import { Signal } from '../../lib/signal';

/* The choices of Board. `KanbanPrefs`: its setting, one for all devices (lib/prefs.ts: "kanban.view").
 * `KanbanView`: what is only a view and stays on each device. */

/** Open columns next to each other; a large part with the small ones around it; or a row for each column. */
export type Look = 'columns' | 'box' | 'rows';

export interface KanbanPrefs {
  view: Look;
}

const KEY = 'bento.kanban';
const tidy = (kept: Partial<KanbanPrefs> | null): KanbanPrefs => ({ view: kept?.view === 'box' || kept?.view === 'rows' ? kept.view : 'columns' });

function read<T>(key: string, make: (kept: Partial<T> | null) => T): T {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) || 'null');
    return make(kept && typeof kept === 'object' ? (kept as Partial<T>) : null);
  } catch {
    return make(null);
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* no storage: the choice holds until the page is closed */
  }
}

export const prefs = new Signal<KanbanPrefs>(read(KEY, tidy));

function keep(change: Partial<KanbanPrefs>): void {
  prefs.set({ ...prefs.value, ...change });
  write(KEY, prefs.value);
}
const shareFields = syncedFields('kanban', prefs, keep, tidy, () => hasKept(KEY));

export function setPrefs(change: Partial<KanbanPrefs>): void {
  keep(change);
  shareFields(change);
}

// ---------- on this device ----------

export interface KanbanView {
  /** The board that was opened last. */
  open: string | null;
  /** The columns that are folded. */
  folded: string[];
  /** Of a board the column that is large in the bento box. */
  large: Record<string, string>;
}

const VIEW_KEY = 'bento.kanban.view';
export const view = new Signal<KanbanView>(
  read<KanbanView>(VIEW_KEY, (k) => ({
    open: typeof k?.open === 'string' ? k.open : null,
    folded: Array.isArray(k?.folded) ? k.folded.filter((id) => typeof id === 'string') : [],
    large: k?.large && typeof k.large === 'object' ? k.large : {},
  })),
);

export function setView(change: Partial<KanbanView>): void {
  view.set({ ...view.value, ...change });
  write(VIEW_KEY, view.value);
}

/** (Only the last ones are kept: a column that is deleted falls out by itself.) */
export const fold = (id: string, on: boolean): void => setView({ folded: [...view.value.folded.filter((x) => x !== id), ...(on ? [id] : [])].slice(-200) });
export const makeLarge = (boardId: string, columnId: string): void => setView({ large: Object.fromEntries([...Object.entries(view.value.large).filter(([b]) => b !== boardId), [boardId, columnId]].slice(-100)) });
