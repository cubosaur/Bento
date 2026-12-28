/** What stands in the Add line of a day (or of a task with sub-tasks) and was not added yet. It is
 *  kept on the device: the phone may end the app while it is away. */
const KEY = 'bento.tasks.typing';
/** The newest ones: a line of a week long past need not be remembered. */
const MAX = 20;

function read(): [string, string][] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((k): k is [string, string] => Array.isArray(k) && typeof k[0] === 'string' && typeof k[1] === 'string') : [];
  } catch {
    return [];
  }
}

const lines = new Map(read());

/** The text of the line of this day, or of this task. */
export const typing = (of: string): string => lines.get(of) ?? '';

export function setTyping(of: string, text: string): void {
  lines.delete(of);
  if (text) lines.set(of, text);
  try {
    if (lines.size) localStorage.setItem(KEY, JSON.stringify([...lines].slice(-MAX)));
    else localStorage.removeItem(KEY);
  } catch {
    // Not kept: the text still stands in its line.
  }
}
