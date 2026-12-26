import { Signal } from './signal';

/* The keys of the doors that are open on this page (lib/pinLock.ts, the journal), for a question that is
 * about more than one plugin: what agents did behind a lock is told, and taken back, only with its key
 * (lib/agents.ts). */

const keys = new Map<string, () => string | null>();

export const doorKey = (header: string, key: () => string | null): void => void keys.set(header, key);
export const doorKeys = (): Record<string, string> => Object.fromEntries([...keys].flatMap(([header, key]) => (key() ? [[header, key()!]] : [])));

/** Counts up when one of them opened or closed. */
export const doorsMoved = new Signal(0);
export const doorMoved = (): void => doorsMoved.set(doorsMoved.value + 1);
