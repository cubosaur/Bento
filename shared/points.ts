/* The points of the meeting notes, one on each line. The page and the server share this file. */

/** The lines of notes as points: a bullet that was typed ("- ", as before 1.43) and empty lines
 *  are not kept, so notes written before show as the list they were meant to be. */
export const asPoints = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•·–]\s+/, '').replace(/^\s*[-*•·–]\s*$/, ''))
    .filter((l) => l.trim())
    .join('\n');

/** The first letter as a capital. */
export const upFirst = (s: string) => {
  const [c = ''] = s;
  return c.toUpperCase() + s.slice(c.length);
};

/** A point as it is kept once the field is left: it starts with
 *  a capital and ends with a full stop. A first word with a capital inside ("iPhone"), a link or
 *  an address keeps its small letter; a point that ends in a sign (. ! ? … : ; ,), an emoji or a
 *  link gets no full stop. Migration 0016 put the notes from before right by the same rules, once. */
export function polish(line: string): string {
  let l = line.trim();
  if (!l) return '';
  const first = l.split(' ')[0];
  const rest = first.slice(1);
  if (/^\p{Ll}/u.test(l) && rest === rest.toLowerCase() && !first.includes('://') && !first.includes('@') && !first.startsWith('www.')) l = upFirst(l);
  const bare = l.replace(/["'”’»)\]]+$/, '');
  const end = [...bare].pop() ?? '';
  if (end && !'.!?…:;,'.includes(end) && end.codePointAt(0)! < 0x2190 && !l.slice(l.lastIndexOf(' ') + 1).includes('://')) l += '.';
  return l;
}

/** All the points polished, without the empty ones. */
export const polishAll = (text: string) => asPoints(text).split('\n').map(polish).filter(Boolean).join('\n');
