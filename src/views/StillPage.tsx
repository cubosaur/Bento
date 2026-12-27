import { Component, memo, type CSSProperties, type ReactNode } from 'react';
import { PageLine, WeekArrows } from '../components/PageLine';
import { PagePicture } from '../components/PagePicture';
import { useByWeek, type PageProps, type Plugin } from '../lib/plugins';
import { Still } from '../lib/still';
import { zoom } from '../lib/zoom';

/* A page as it is now, small: in a new tab with "Pages". It is the page itself, laid out as in a
 * window of its own that is not wide, so its letters are larger than in a picture of this window, and
 * made smaller as a whole. It follows its data, but only to look at (lib/still.ts). */

/** How wide a page is laid out (a narrower window: as wide as that). */
const PAGE_W = 1040;
/** The title bar of the window that a page is laid out for. */
const BAR = 36;

const nothing = (): void => undefined;

/** A page that cannot be drawn does not take the new tab with it: its drawing stands there. */
class Safe extends Component<{ instead: ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    return this.state.broken ? this.props.instead : this.props.children;
  }
}

const Page = memo(function Page({ page, start, mobile }: { page: Plugin; start: string; mobile: boolean }) {
  const byWeek = useByWeek(page);
  const props: PageProps = { mobile, bar: false, start, setStart: nothing, go: nothing };
  const Own = page.still?.page;
  return (
    <Still value={true}>
      {!Own && (
        <PageLine page={page} byWeek={byWeek} props={props}>
          {byWeek && <WeekArrows {...props} />}
        </PageLine>
      )}
      {Own ? <Own {...props} /> : <page.page {...props} />}
    </Still>
  );
});

/** `w`, `h`: the room for it. */
export function StillPage({ page, w, h, start, mobile }: { page: Plugin; w: number; h: number; start: string; mobile: boolean }) {
  const wide = Math.max(Math.min(PAGE_W, window.innerWidth / zoom()), w);
  const k = w / wide;
  return (
    <Safe instead={<PagePicture of={page} />}>
      <div className={`main still${mobile ? ' is-mobile' : ''}`} inert style={{ width: wide, height: h / k, scale: String(k), '--win-h': `${h / k + BAR}px` } as CSSProperties}>
        <Page page={page} start={start} mobile={mobile} />
      </div>
    </Safe>
  );
}
