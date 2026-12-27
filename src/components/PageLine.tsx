import type { ReactNode } from 'react';
import { addDays, monthYear } from '../lib/dates';
import type { PageProps, Plugin } from '../lib/plugins';
import { Icon } from './Icon';

/** The arrows of a page that goes by the week. */
export function WeekArrows({ start, setStart }: Pick<PageProps, 'start' | 'setStart'>) {
  return (
    <div className="week-nav">
      <button className="icon-btn" aria-label="Earlier week" title="Earlier week (Ctrl+←)" onClick={() => setStart(addDays(start, -7))}>
        <Icon name="left" />
      </button>
      <button className="icon-btn" aria-label="Later week" title="Later week (Ctrl+→)" onClick={() => setStart(addDays(start, 7))}>
        <Icon name="right" />
      </button>
    </div>
  );
}

/** The first line of a page that goes by the week or the month, or has buttons: the month (or what
 *  the page puts there), and at the right end the buttons of the page and what stands after them
 *  (`children`: This week, the arrows), at the same place on every page. A page without any has no
 *  line (app.css). */
export function PageLine({ page, byWeek, props, children }: { page: Plugin | null; byWeek: boolean; props: PageProps; children: ReactNode }) {
  const Head = page?.head;
  const Lead = page?.lead;
  const Title = page?.title;
  /** The page has its own first line, with room for the arrows at its right. */
  const ownLine = !!page?.ownLine && !props.mobile;
  return (
    <header className={`page-line${ownLine ? ' own' : ''}`}>
      {!ownLine && (
        <span className="page-line-lead">
          {Lead ? (
            <Lead {...props} />
          ) : byWeek ? (
            <span className="month">{monthYear(props.start)}</span>
          ) : (
            Title && (
              <span className="month">
                <Title {...props} inTab />
              </span>
            )
          )}
        </span>
      )}
      <span className="page-line-end">
        {Head && <Head {...props} />}
        {children}
      </span>
    </header>
  );
}
