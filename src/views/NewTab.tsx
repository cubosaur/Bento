import { startTransition, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '../components/Icon';
import { PagePicture } from '../components/PagePicture';
import { weekNumber } from '../lib/dates';
import { calm, newTabGrid, newTabLook, type NewTabLook } from '../lib/look';
import { useByWeek, usePlugins, type Plugin } from '../lib/plugins';
import { useSignal } from '../lib/signal';
import { Still } from '../lib/still';
import { whenIdle } from '../lib/store';
import { addBehind } from '../lib/tabs';
import { inPage } from '../lib/zoom';
import { StillPage } from './StillPage';

/* An empty tab (the Windows app: lib/tabs.ts, EMPTY): the pages to pick from, in the order of the
 * sidebar. How they show is a setting (Settings, Appearance: New tab): an icon and a name, a card
 * with the text of the plugin, or the page itself, small and live (StillPage.tsx). */

const INSIDE: Record<Exclude<NewTabLook, 'pages'>, (p: Plugin) => ReactNode> = {
  icons: (p) => (
    <>
      <span className="newtab-box">
        <Icon name={p.icon} size={28} />
      </span>
      {p.name}
    </>
  ),
  cards: (p) => (
    <>
      <Icon name={p.icon} size={20} />
      <span>
        <b>{p.name}</b>
        <small>{p.text}</small>
      </span>
    </>
  ),
};

const STEP: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };

/** The arrows go to the next one in that direction, whatever stands how. */
function onArrow(e: KeyboardEvent<HTMLElement>): void {
  const step = STEP[e.key];
  const from = (e.target as HTMLElement).closest('.newtab-go');
  if (!step || !from || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  const middle = (el: Element) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  const [x0, y0] = middle(from);
  let next: HTMLElement | null = null;
  let least = Infinity;
  for (const to of e.currentTarget.querySelectorAll<HTMLElement>('.newtab-go')) {
    const [x, y] = middle(to);
    const along = (x - x0) * step[0] + (y - y0) * step[1];
    const far = along + 2 * (Math.abs((x - x0) * step[1]) + Math.abs((y - y0) * step[0]));
    if (along < 4 || far >= least) continue;
    least = far;
    next = to;
  }
  next?.focus();
}

interface Props {
  mobile: boolean;
  /** The week a page opens on. */
  start: string;
  go: (view: string, place?: unknown) => void;
  onMenu: (id: string, at: { x: number; y: number }) => void;
}

/** What a button of a page does: a click opens it here, with Ctrl or the middle button in a tab
 *  behind, a right click has the menu of the sidebar. `place`: where in the page. */
const picks = (p: Plugin, { go, onMenu }: Props, place?: () => unknown, onGo?: (e: HTMLElement) => void) => ({
  'aria-label': p.name,
  onClick: (e: MouseEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey) return addBehind(p.id, place?.());
    onGo?.(e.currentTarget);
    go(p.id, place?.());
  },
  onMouseDown: (e: MouseEvent) => e.button === 1 && e.preventDefault(),
  onAuxClick: (e: MouseEvent) => e.button === 1 && addBehind(p.id, place?.()),
  onContextMenu: (e: MouseEvent) => {
    e.preventDefault();
    onMenu(p.id, { x: e.clientX, y: e.clientY });
  },
});

export function NewTab(props: Props) {
  const { shown } = usePlugins();
  const look = useSignal(newTabLook);
  const box = useRef<HTMLDivElement>(null);
  // The keys start at the first page.
  useEffect(() => box.current?.querySelector<HTMLElement>('.newtab-go')?.focus({ preventScroll: true }), []);
  return (
    <div className={`newtab ${look}`} ref={box} onKeyDown={onArrow}>
      {look === 'pages' ? (
        <Pages {...props} shown={shown} />
      ) : (
        <div className="newtab-in">
          {shown.map((p, i) => (
            <button key={p.id} className="newtab-tile newtab-go" style={{ '--i': i } as CSSProperties} {...picks(p, props)}>
              {INSIDE[look](p)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- the pages themselves ----------

/** Between two of them, and around all (app.css: .newtab-grid). */
const GAP = 14;
/** Neither gets smaller than this. */
const LEAST_W = 210;
const LEAST_H = 150;
/** The line with the name over each, and how much of the next row shows, so it is seen that there
 *  is more. */
const HEAD = 28;

/** The pages over all of the tab: as many next to each other, and as many rows, as the person picked
 *  (Settings, Appearance: Pages grid); the others are a scroll down. */
function Pages(props: Props & { shown: Plugin[] }) {
  const { shown, start, mobile } = props;
  const grid = useSignal(newTabGrid);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current?.parentElement;
    if (!el) return;
    const read = () => setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // (The keys start at the first page here too: the pages are there once the room is known.)
  const there = room.w > 0;
  useEffect(() => {
    if (there) box.current?.querySelector<HTMLElement>('.newtab-go')?.focus({ preventScroll: true });
  }, [there]);
  // One page after the other, so the tab is there at once and answers while they are drawn.
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    if (!there || drawn >= shown.length) return;
    let on = true;
    whenIdle(() => on && startTransition(() => setDrawn((n) => n + 1)), 150);
    return () => void (on = false);
  }, [drawn, shown.length, there]);

  const cols = Math.max(1, Math.min(grid, Math.floor((room.w - GAP) / (LEAST_W + GAP))));
  const rows = Math.ceil(shown.length / cols);
  const fit = Math.min(grid, rows);
  const w = Math.floor((room.w - GAP * (cols + 1)) / cols);
  const h = Math.max(LEAST_H, Math.floor((room.h - GAP * (fit + 1) - (rows > fit ? HEAD : 0)) / fit));
  return (
    <div className="newtab-grid" ref={box} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: h }}>
      {there &&
        shown.map((p, i) => (
          <div key={p.id} className="newtab-page" style={{ '--i': i } as CSSProperties}>
            <PageHead page={p} start={start} />
            <div className={`newtab-live${i < drawn ? ' on' : ''}`}>{i < drawn && <StillPage page={p} w={w - 2} h={h - HEAD - 2} start={start} mobile={mobile} />}</div>
            <button className="newtab-go" {...picks(p, props, p.still?.place, (b) => grow(b.parentElement!.querySelector('.newtab-live')!))} />
          </div>
        ))}
    </div>
  );
}

/** The name of a page, and what its tab will say after it (the week, the month, the canvas). */
function PageHead({ page, start }: { page: Plugin; start: string }) {
  const byWeek = useByWeek(page);
  const { title: Title, mark: Mark } = page;
  return (
    <div className="newtab-head">
      <Icon name={page.icon} size={14} />
      <b>{page.name}</b>
      <Still value={true}>
        <small>{byWeek ? `Week ${weekNumber(start)}` : Title && <Title mobile={false} bar={false} start={start} setStart={() => undefined} go={() => undefined} inTab />}</small>
        {Mark && <Mark />}
      </Still>
    </div>
  );
}

/** The page that was picked grows out of its small one. */
function grow(from: HTMLElement): void {
  if (calm()) return;
  const a = from.getBoundingClientRect();
  // (Before the next paint: the page is there by then.)
  requestAnimationFrame(() => {
    const main = document.querySelector<HTMLElement>('.shell > .main');
    if (!main || main.querySelector(':scope > .newtab')) return;
    const b = main.getBoundingClientRect();
    const k = a.width / b.width;
    // (It comes in as a whole: what is on it does not come in one by one as well.)
    for (const one of main.getAnimations({ subtree: true })) if (one.effect?.getComputedTiming().endTime !== Infinity) one.finish();
    main.animate(
      [
        { transformOrigin: '0 0', transform: `translate(${inPage(a.left - b.left)}px, ${inPage(a.top - b.top)}px) scale(${k})`, clipPath: `inset(0 0 ${Math.max(0, inPage(b.height - a.height / k))}px 0 round ${12 / k}px)` },
        { transformOrigin: '0 0', transform: 'none', clipPath: 'inset(0 0 0 0 round 0px)' },
      ],
      { duration: 280, easing: 'cubic-bezier(0.3, 0.75, 0.25, 1)' },
    );
  });
}

/** How many of them a preview has room for. */
const FIT: Record<Exclude<NewTabLook, 'pages'>, number> = { icons: 10, cards: 6 };

/** A small window with a new tab in it: the tip of a choice in Settings. It is drawn for its size,
 *  with fewer and larger things than the page itself has. */
export function NewTabPreview({ look }: { look: NewTabLook }) {
  const { shown } = usePlugins();
  const grid = useSignal(newTabGrid);
  return (
    <span className="newtab-pre">
      <span className="newtab-pre-bar">
        <i />
        <Icon name="plus" size={9} />
      </span>
      <span className={`newtab-pre-in ${look}`} style={{ '--grid': grid } as CSSProperties}>
        {shown.slice(0, look === 'pages' ? grid * grid : FIT[look]).map((p) => (
          <span key={p.id}>
            {look === 'icons' && (
              <>
                <span className="newtab-box">
                  <Icon name={p.icon} size={21} />
                </span>
                <em>{p.name}</em>
              </>
            )}
            {look === 'cards' && (
              <>
                <Icon name={p.icon} size={17} />
                <span>
                  <b>{p.name}</b>
                  <i />
                  <i />
                </span>
              </>
            )}
            {look === 'pages' && (
              <>
                <PagePicture of={p} />
                <em>{p.name}</em>
              </>
            )}
          </span>
        ))}
      </span>
    </span>
  );
}
