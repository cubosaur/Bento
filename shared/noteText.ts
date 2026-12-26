/* The text of a note as Markdown. A note is kept as a few tags of HTML (src/plugins/notes/weekNotes.ts:
 * lines, points inside points, bold, italic, strike, links, highlights): the server has no DOM to
 * read it with, and needs none for so little. */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (text: string) =>
  text.replace(/&(#x?[\da-f]+|\w+);/gi, (all, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? all;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

const AROUND: Record<string, string> = { b: '**', strong: '**', i: '_', em: '_', s: '~~', strike: '~~', del: '~~', mark: '==' };

/** Lines, points ("- ", inside another one with two spaces more), **bold**, _italic_, ~~strike~~,
 *  ==highlight== and [links](address). */
export function toMarkdown(html: string): string {
  const out: string[] = [];
  let line = '';
  let deep = 0;
  /** The point that begins with the next word. */
  let point = false;
  const links: string[] = [];
  const end = () => {
    if (line.trim()) out.push(line.trimEnd());
    line = '';
  };
  const add = (text: string) => {
    if (!text) return;
    if (point && text.trim()) {
      line = `${'  '.repeat(Math.max(0, deep - 1))}- `;
      point = false;
      text = text.trimStart();
    }
    line += text;
  };
  for (const [, tag, text] of html.matchAll(/<(\/?[a-z][^>]*)>|([^<]+)/gi)) {
    if (text !== undefined) {
      add(plain(text).replace(/\s+/g, ' '));
      continue;
    }
    const shut = tag[0] === '/';
    const name = tag.match(/^\/?([a-z][a-z\d]*)/i)![1].toLowerCase();
    if (name === 'ul' || name === 'ol') {
      end();
      point = false;
      deep = Math.max(0, deep + (shut ? -1 : 1));
    } else if (name === 'li') {
      end();
      point = !shut;
    } else if (name === 'br' || name === 'div' || name === 'p') end();
    else if (name === 'a') {
      if (!shut) {
        links.push(plain(tag.match(/\bhref\s*=\s*"([^"]*)"/i)?.[1] ?? ''));
        add('[');
      } else if (links.length) add(`](${links.pop()})`);
    } else if (AROUND[name]) add(AROUND[name]);
  }
  end();
  return out.join('\n');
}
