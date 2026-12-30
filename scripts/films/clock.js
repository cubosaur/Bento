// Runs before the page of a clip: from `__hold()` on the time of the page stands still, and `__tick(ms)`
// lets it go on by so much: timers, frames and movements. So a clip has each picture, however slow the
// computer is.
(() => {
  const W = window, R = { raf: W.requestAnimationFrame.bind(W), caf: W.cancelAnimationFrame.bind(W), st: W.setTimeout.bind(W), ct: W.clearTimeout.bind(W), pn: performance.now.bind(performance), dn: Date.now };
  let held = false, now = 0, n = 1e8, dayAt = 0;
  const rafs = new Map(), timers = new Map(), seen = new WeakMap();
  performance.now = () => (held ? now : R.pn());
  W.requestAnimationFrame = (f) => (held ? (rafs.set(++n, f), n) : R.raf(f));
  W.cancelAnimationFrame = (id) => (rafs.delete(id) ? undefined : R.caf(id));
  W.setTimeout = (f, ms = 0, ...a) => (held && typeof f === 'function' ? (timers.set(++n, { at: now + Math.max(0, +ms || 0), f: () => f(...a) }), n) : R.st(f, ms, ...a));
  W.clearTimeout = (id) => (timers.delete(id) ? undefined : R.ct(id));
  const anims = (dt) => {
    for (const a of document.getAnimations()) {
      try {
        if (!seen.has(a)) { const at = Number(a.currentTime) || 0; a.pause(); a.currentTime = Math.min(at, 12); seen.set(a, 1); continue; }
        const end = a.effect.getComputedTiming().endTime, to = Number(a.currentTime) + dt * (a.playbackRate || 1);
        if (to >= end) a.finish(); else a.currentTime = to;
      } catch {}
    }
  };
  W.__hold = () => { if (!held) { now = R.pn(); held = true; } anims(0); };
  W.__tick = async (dt) => {
    now += dt;
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && timers.delete(id)) t.f();
    const due = [...rafs.values()]; rafs.clear();
    for (const f of due) f(now);
    await new Promise((r) => R.st(r, 0));
    anims(dt);
    await new Promise((r) => R.raf(() => R.raf(r)));
    anims(0);
  };
})();
