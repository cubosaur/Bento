import { createContext, useContext } from 'react';

/* A page that is only looked at: a new tab shows each page itself, small and live
 * (views/StillPage.tsx). It is drawn as always and follows its data, but nobody works in it: nothing
 * in it can be pressed or gets the focus (`inert`), and it takes nothing from the page the person is
 * on. So what a page does beyond its own box asks `useStill()` first and does nothing then: a
 * listener on the window (keys, a paste, a picked text), a request that was meant for the page
 * itself ("New event" from another page), the lock of a plugin that hears that its page shows. With
 * a PIN such a page shows only that it is locked, also while the lock is open. */

export const Still = createContext(false);
export const useStill = (): boolean => useContext(Still);

/** A still page is a look at the first things of a long list, not all of it. */
export const STILL_MOST = 14;
