/* The text of a note as Markdown, and back. A note is kept as a few tags of HTML
 * (src/plugins/notes/weekNotes.ts: lines, points inside points, bold, italic, strike, links,
 * highlights): the server has no DOM to read it with, and needs none for so little.
 *
 *   - point, and two spaces more for a point inside it
 *   **bold**  _italic_  ~~strike~~  [words](address)
 *   ==yellow==  ==green=={green}  ==red=={red}
 *
 * A sign that is meant as it stands has a \ before it. There and back again gives the same note. */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (text: string) =>
  text.replace(/&(#x?[\da-f]+|\w+);/gi, (all, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? all;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const LETTER = /[\p{L}\d]/u;
/** The signs that mean something in Markdown, as they stand. */
const asItStands = (text: string) =>
  text
    .replace(/\\(?=[\\*_~=[\-#•]|$)/g, '\\\\')
    .replace(/\*/g, '\\*')
    .replace(/~~/g, '\\~\\~')
    .replace(/==/g, '\\=\\=')
    .replace(/\[(?=[^\]]*\]\()/g, '\\[')
    .replace(/_/g, (_, at: number, all: string) => (LETTER.test(all[at - 1] ?? '') && LETTER.test(all[at + 1] ?? '') ? '_' : '\\_'));

const AROUND: Record<string, string> = { b: '**', strong: '**', i: '_', em: '_', s: '~~', strike: '~~', del: '~~', mark: '==' };
const COLOURS: Record<string, string> = { 'hl-g': '{green}', 'hl-r': '{red}' };

export function toMarkdown(source: string): string {
  const out: string[] = [];
  let line = '';
  let deep = 0;
  /** The point that begins with the next word. */
  let point = false;
  /** Inside a line that has nothing yet: an empty one stays when it ends. */
  let empty = false;
  const links: string[] = [];
  const marks: string[] = [];
  const end = () => {
    if (line.trim()) out.push(line.trimEnd());
    line = '';
  };
  const add = (text: string, words = false) => {
    if (!text) return;
    if (words && text.trim()) empty = false;
    if (point && text.trim()) {
      line = `${'  '.repeat(Math.max(0, deep - 1))}- `;
      point = false;
      text = text.trimStart();
    } else if (words && !line.trim() && !deep) text = text.trimStart().replace(/^(?=[-*•#] )/, '\\');
    line += text;
  };
  for (const [, tag, text] of source.matchAll(/<(\/?[a-z][^>]*)>|([^<]+)/gi)) {
    if (text !== undefined) {
      add(asItStands(plain(text).replace(/\s+/g, ' ')), true);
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
    } else if (name === 'div' || name === 'p') {
      end();
      if (shut && empty && !deep) out.push('');
      empty = !shut;
    } else if (name === 'br') {
      if (line.trim()) end();
    } else if (name === 'a') {
      if (!shut) {
        links.push(plain(tag.match(/\bhref\s*=\s*"([^"]*)"/i)?.[1] ?? ''));
        add('[');
      } else if (links.length) add(`](${links.pop()})`);
    } else if (AROUND[name]) {
      add(AROUND[name]);
      if (name === 'mark') {
        if (!shut) marks.push(COLOURS[tag.match(/hl-[gr]/)?.[0] ?? ''] ?? '');
        else add(marks.pop() ?? '');
      }
    }
  }
  end();
  while (out.length && !out.at(-1)) out.pop();
  return out.join('\n');
}

/** Where a text that began with `sign` ends: the next one that is not escaped. */
function closing(text: string, sign: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text.startsWith(sign, i) && i > from && !/\s/.test(text[i - 1])) {
      // ("snake_case": a sign inside a word is no end.)
      if (sign.length === 1 && LETTER.test(text[i + 1] ?? '')) continue;
      if (sign === '*' && text[i + 1] === '*') {
        i++;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function inline(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '\\' && /[\\*_~=[\-#•]/.test(text[i + 1] ?? '')) {
      out += html(text[i + 1]);
      i += 2;
      continue;
    }
    if (c === '[') {
      const link = text.slice(i).match(/^\[((?:\\.|[^\]\\])+)\]\(((?:https?:|mailto:)[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)/i);
      if (link) {
        out += `<a href="${html(link[2])}">${inline(link[1])}</a>`;
        i += link[0].length;
        continue;
      }
    }
    const sign = ['**', '~~', '==', '_', '*'].find((s) => text.startsWith(s, i));
    // (A sign begins something only before a word, and a single one not inside of a word.)
    if (sign && text[i + sign.length] && !/\s/.test(text[i + sign.length]) && !(sign.length === 1 && LETTER.test(text[i - 1] ?? ''))) {
      const to = closing(text, sign, i + sign.length);
      if (to > 0) {
        const inner = inline(text.slice(i + sign.length, to));
        i = to + sign.length;
        if (sign === '==') {
          const colour = text.slice(i).match(/^\{(green|red|yellow)\}/);
          if (colour) i += colour[0].length;
          out += `<mark class="hl-${(colour?.[1] ?? 'yellow')[0]}">${inner}</mark>`;
        } else {
          const tag = sign === '**' ? 'b' : sign === '~~' ? 's' : 'i';
          out += `<${tag}>${inner}</${tag}>`;
        }
        continue;
      }
    }
    out += html(c);
    i++;
  }
  return out;
}

export function toHtml(markdown: string): string {
  let out = '';
  let deep = 0;
  const shut = (to: number) => {
    for (; deep > to; deep--) out += '</li></ul>';
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').split('\n')) {
    const point = line.match(/^( *)[-*•] +(?:\[[ xX]\] +)?(.*)$/);
    if (point) {
      const to = Math.min(Math.floor(point[1].length / 2) + 1, deep + 1);
      if (to > deep) out += '<ul><li>';
      else {
        shut(to);
        out += '</li><li>';
      }
      deep = to;
      out += inline(point[2].trim());
      continue;
    }
    shut(0);
    // (There are no headings in a note: one is a bold line.)
    const heading = line.match(/^ {0,3}#{1,6} +(.*?)(?: +#+)? *$/);
    out += `<div>${heading ? `<b>${inline(heading[1].trim())}</b>` : inline(line.trim()) || '<br>'}</div>`;
  }
  shut(0);
  return out.replace(/(<div><br><\/div>)+$/, '');
}
