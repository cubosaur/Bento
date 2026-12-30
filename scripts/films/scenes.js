// The films of the README: what is where at each moment. The numbers are seconds, places on the stage
// (1200 x 750) and places on a page of Bento (in its own pixels).
let T0 = 0; // the time of the picture (the clips stand still inside a picture)
const play = (from, speed = 1) => Math.max(0, (T0 - from) * speed);
const shift = (dx, dy) => T((2 * dx) / W, (-2 * dy) / H);
const LOOK = new URLSearchParams(location.search).get('look') ?? 'dark';
const OTHER = LOOK === 'dark' ? 'light' : 'dark';
const pg = (n) => `${n}-${LOOK}`, op = (n) => `${n}-${OTHER}`;

const FLOOD = { notes: '#6d4dff', calendar: '#1f6bff', board: '#ff7a2f', canvas: '#ff4f97', consistency: '#12b76a', fitness: '#ff3d55', journal: '#ffc21a', meetings: '#8f5bff', achievements: '#ff9f1a', tags: '#12b5a6', health: '#ff5d8f' };
const NAMES = { notes: 'Notes', calendar: 'Calendar', board: 'Board', canvas: 'Canvas', consistency: 'Consistency', fitness: 'Fitness', journal: 'Journal', meetings: 'Meeting notes', achievements: 'Achievements', tags: 'Tags', health: 'Health' };
const fit = (n) => Math.min(310, Math.floor(1090 / (word(NAMES[n], 100, '800', 'Bricolage', -0.045).w / 100)));
/** One scene: the ground, the word, and the window, that comes close to a place in it. */
function plate(n, { v = flat, mask: k = null, word: ww = 1, win, ct = 0, up = 1, wx = 0, ground = true, split = 0 }) {
  g.mask(k);
  if (ground) g.bg(FLOOD[n]);
  const px = fit(n);
  g.text(NAMES[n], M(v, T(4 + wx, 118 + px * 0.42, -120)), { px, col: '#ffffff', alpha: ww, spacing: -0.045 });
  g.page(pg(n), M(v, win), { ct, r: 16, shadow: 1.5, line: 0.16, split });
  g.mask(null);
}
/** The window so that (x, y) of the page is in the middle of the picture at `s`. */
const pose = (n, x, y, s, { yaw = 0, pitch = 0, roll = 0, cx = W / 2, cy = H / 2 } = {}) => ({ x, y, s, yaw, pitch, roll, cx, cy, k: W / pages[pg(n)].w });
const place = (p) => M(T(p.cx, p.cy), RZ(p.roll), RX(p.pitch), RY(p.yaw), S(p.s / p.k), T(-p.x * p.k, -p.y * p.k));
const tween = (a, b, e) => ({ ...mixO(a, b, e), s: Math.exp(mix(Math.log(a.s), Math.log(b.s), e)) });
const REST = (n, o = {}) => pose(n, pages[pg(n)].w / 2, pages[pg(n)].h / 2, 0.8 * (1120 / pages[pg(n)].w), { yaw: -15, pitch: 7, roll: 2.5, cx: 680, cy: 500, ...o });
const BEAT = 0.36, Z = 13.35 + 6 * BEAT, AWAY = 4.36, ROUND = Z + AWAY + 0.85, HEAD = Math.round((Z + 3.3) * 25) / 25;
/** The pages one after the other, and at the end all of them, the box and the sign. */
function pagesOnTheBeat(t) {
  const dark = LOOK === 'dark';
  // --- 1 Notes
  const s1 = (o = {}) => {
    const e = seg(t, 0.65, 1.05, E.io), out = seg(t, 3.05, 3.4, E.in);
    let p = tween(REST('notes'), pose('notes', 285, 290, 1.95), e);
    p = tween(p, pose('notes', 137, 430, 9), out);
    plate('notes', { win: place(p), ct: play(0.95, 1.6), word: 1 - e, wx: -260 * e, ...o });
  };
  // --- 2 Calendar
  const s2 = (o = {}) => {
    const up = seg(t, 3.2, 3.75, (x) => E.back(x, 1.1)), e = seg(t, 4.05, 4.4, E.io);
    const from = { ...REST('calendar', { yaw: 14, roll: -2.5 }), cy: 1250, s: 0.7, roll: -14 };
    let p = tween(tween(from, REST('calendar', { yaw: 14, roll: -2.5 }), up), pose('calendar', 850, 440, 1.75), e);
    plate('calendar', { win: place(p), ct: play(4.25, 1.35), word: seg(t, 3.25, 3.5, E.out) * (1 - e), wx: 120 * (1 - seg(t, 3.25, 3.7, E.out)) - 260 * e, ...o });
  };
  // --- 3 Board
  const s3 = (o = {}) => {
    const e = seg(t, 6.55, 6.9, E.io);
    const p = tween(REST('board', { yaw: -13 }), pose('board', 520, 235, 1.16), e);
    plate('board', { win: place(p), ct: play(6.75, 1.4), word: 1 - e, wx: -260 * e, ...o });
  };
  // --- 4 Canvas
  const s4 = (o = {}) => {
    const up = seg(t, 8.35, 8.8, E.out), e = seg(t, 8.95, 9.3, E.io), out = seg(t, 10.55, 10.95, E.in);
    let p = tween({ ...REST('canvas'), yaw: 40, s: 0.62 }, REST('canvas', { yaw: 13, roll: -2 }), up);
    p = tween(p, pose('canvas', 292, 342, 2.1), e); p = tween(p, pose('canvas', 292, 342, 3.4), out);
    plate('canvas', { win: place(p), ct: play(8.95, 1.35), word: 1 - e, wx: -260 * e, ...o });
  };
  // --- 5 Routines
  const s5 = (o = {}) => {
    const grow = seg(t, 10.65, 11.15, E.out5), e = seg(t, 11.3, 11.65, E.io);
    let p = tween({ ...REST('consistency'), s: 0.4 }, REST('consistency', { yaw: -12 }), grow);
    p = tween(p, pose('consistency', 446, 262, 1.66), e);
    plate('consistency', { win: place(p), ct: play(11.35, 1.9), word: seg(t, 10.75, 10.95) * (1 - e), wx: -260 * e, ...o });
  };
  if (t < 3.2) s1();
  else if (t < 3.45) { // out of the last tick comes the next page
    const o = seg(t, 3.05, 3.4, E.in), s = Math.exp(mix(Math.log(1.95), Math.log(9), o)), x = mix(285, 137, o), y = mix(290, 430, o);
    s1(); s2({ mask: { kind: 1, a: [600 + (137 - x) * s, 375 + (430 - y) * s, mix(8 * s, 1050, seg(t, 3.2, 3.45, E.in)), 0] } });
  }
  else if (t < 5.95) s2();
  else if (t < 6.45) { const e = seg(t, 5.95, 6.45, E.whip); s3({ v: M(shift(1500 * (1 - e), 0), flat) }); g.q({ m: M(shift(-1500 * e, 0), flat), w: W, h: H, col: hex(FLOOD.calendar) }); s2({ v: M(shift(-1500 * e, 0), flat), ground: false }); }
  else if (t < 8.3) s3();
  else if (t < 8.65) { // stripes that run against each other
    s3(); const e = seg(t, 8.3, 8.65, E.io); s4({ mask: { kind: 3, a: [mix(-900, 1500, e), -60, mix(1900, -500, e), 0], b: [0.32, 0.947, 118, 0] } });
  } else if (t < 10.7) s4();
  else if (t < 11.0) { s4(); const r = mix(150, 800, seg(t, 10.7, 11.0, E.in)); g.box(M(flat, T(600 - r - 26, 375 - r - 26)), 2 * r + 52, 2 * r + 52, '#ff5a4d', { r: r + 26 }); s5({ mask: { kind: 1, a: [600, 375, r, 0] } }); }
  else if (t < 13.35) s5();
  // --- 6 The rest, one on each half beat
  else if (t < Z) {
    const q = ['fitness', 'journal', 'meetings', 'achievements', 'tags', 'health'], i = Math.min(5, Math.floor((t - 13.35) / BEAT)), n = q[i], u = (t - 13.35 - i * BEAT) / BEAT;
    const side = i % 2 ? 1 : -1;
    const p = REST(n, { yaw: 13 * side, roll: -2.5 * side }), e = E.out5(clamp(u * 1.25));
    p.s *= mix(1.28, 1, e); p.cx += side * 90 * (1 - e);
    plate(n, { win: place(p), wx: -side * 70 * (1 - e) });
  }
  // --- 7 All of them, then the sign
  else {
    const G = ['meetings', 'notes', 'journal', 'calendar', 'canvas', 'board', 'fitness', 'consistency', 'tags'], u = t - Z;
    const gone = seg(u, 1.95, 2.4, E.in), iris = seg(u, 2.25, 2.6, E.out);
    const v = cam({ s: mix(1.08, 1, seg(u, 0, 1, E.out)), roll: -5 * (1 - seg(u, 0, 0.9, E.out)) });
    const wall = (name) => G.forEach((n, i) => {
      const c = i % 3, r = (i / 3) | 0, order = [4, 1, 7, 3, 5, 0, 8, 2, 6].indexOf(i);
      const e = seg(u, order * 0.055, 0.36 + order * 0.055, E.out5), s = mix(1.9, 0.315, e) * (1 - gone);
      if (e <= 0 || gone >= 1) return;
      const x = mix(W / 2 + (c - 1) * mix(700, 398, e), W / 2, gone), y = mix(H / 2 + (r - 1) * mix(460, 252, e), H / 2, gone);
      g.page(name(n), M(v, T(x, y), RZ(gone * 50 * (i % 2 ? 1 : -1)), S(s), T(-W / 2, -H / 2)), { r: 30, shadow: name === pg ? 1.4 : 0, line: 0.25, alpha: clamp(e * 2.5), ct: 99, cursor: 0 });
    });
    const f = seg(u, 0.95, 1.45, E.io);
    if (iris < 1) {
      g.bg(dark ? '#12142b' : '#f1eee7', dark ? '#3a2fa0' : '#cdd6ff', [600, 375, 560, 0.7]);
      if (f < 1) wall(pg);
      if (f > 0) { if (f < 1) g.mask({ kind: 2, a: [0.94, 0.34, mix(-40, 1460, f), 0] }); g.bg(dark ? '#f1eee7' : '#12142b'); wall(op); g.mask(null); }
    }
    if (iris > 0) { if (iris < 1) g.mask({ kind: 1, a: [600, 375, 760 * iris, 0] }); g.bg(FLOOD.notes); g.mask(null); }
    // the sign, and then the first scene comes again
    const away = seg(u, AWAY, AWAY + 0.4, E.in), come = seg(u, AWAY + 0.2, AWAY + 0.85, (x) => E.back(x, 0.9));
    sign(u, 2.35, away);
    if (come > 0) plate('notes', { ground: false, word: 1, wx: -1250 * (1 - seg(u, AWAY + 0.2, AWAY + 0.7, E.out5)), win: place(tween({ ...REST('notes'), cy: 1300, roll: 16, yaw: -40 }, REST('notes'), come)) });
  }
}
/** The sign of Bento: its tick is written. */
function sign(t, a, away) {
  const e = seg(t, a, a + 0.4, (x) => E.back(x, 1.6));
  if (e <= 0 || away >= 1) return;
  const s = 236 * e * (1 - 0.3 * away), y = 375 - 700 * away;
  const m = M(flat, T(600 - 262 * seg(t, a + 0.3, a + 0.7, E.io), y), RZ(-25 * (1 - e) + 20 * away));
  g.box(M(m, T(-s / 2, -s / 2 + 24)), s, s, '#000000', { r: s * 0.22, soft: 44, alpha: 0.5 });
  g.box(M(m, T(-s / 2, -s / 2)), s, s, '#1f1f1f', { r: s * 0.22 });
  tick(m, s, seg(t, a + 0.25, a + 0.7, E.io));
  g.text('Bento', M(flat, T(492 + 60 * (1 - seg(t, a + 0.4, a + 0.8, E.out)), y + 72)), { px: 206, alpha: seg(t, a + 0.42, a + 0.62, E.lin), spacing: -0.045 });
}
const TICK = (() => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'path'); e.setAttribute('d', 'M13 33c6 1 10 6 13 13 5-13 13-23 25-30'); const n = e.getTotalLength(); return Array.from({ length: 61 }, (_, i) => { const p = e.getPointAtLength((n * i) / 60); return [p.x, p.y]; }); })();
function tick(m, s, part, alpha = 1, col = '#4cc38a') { const k = s / 64, n = Math.floor(part * 60); if (part <= 0 || alpha <= 0) return; for (let i = 0; i <= n; i++) g.box(M(m, T(-s / 2 + (TICK[i][0] - 3) * k, -s / 2 + (TICK[i][1] - 3) * k)), 6 * k, 6 * k, col, { r: 3 * k, alpha }); }
/** The overview: the same round, but it starts and ends in the middle of the sign. */
function overview(t) {
  const turn = (x) => (x + HEAD) % ROUND, was = T0;
  T0 = turn(was); pagesOnTheBeat(turn(t)); T0 = was;
}
overview.length_ = Math.round(ROUND * 25) / 25;

// =====================================================================================
// One film for each part of the README
// =====================================================================================
/** word, ground, clip; shots: [picture of the clip, seconds, [x, y, scale]]; out: how it comes back to its start. */
const PARTS = {
  tasks: { word: 'Tasks', ground: '#6d4dff', clip: 'long-tasks', speed: 1.55, shots: [[-8, 0.45, [300, 452, 2.0]]], out: ['point', 'top'] },
  calendar: { word: 'Calendar', ground: '#1f6bff', clip: 'long-calendar', tilt: 1, speed: 1.4, shots: [[-8, 0.45, [640, 440, 1.5]], [31, 0.5, [850, 250, 1.6]], [95, 0.35, [850, 455, 1.6]], [115, 0.5, [700, 470, 1.7]]], out: ['whip'] },
  week: { word: 'Weekly notes', ground: '#6d4dff', clip: 'long-week', speed: 1.4, shots: [[-8, 0.45, [800, 226, 1.75]], [108, 0.5, [800, 408, 1.36]]], out: ['drop'] },
  board: { word: 'Board', ground: '#ff7a2f', clip: 'long-board', speed: 1.55, shots: [[-8, 0.45, [350, 262, 1.5]], [52, 0.5, [520, 262, 1.15]], [134, 0.45, [520, 325, 1.95]], [204, 0.5, [520, 262, 1.15]]], out: ['stripes'] },
  sketch: { word: 'Canvas', ground: '#ff4f97', clip: 'long-canvas', tilt: 1, speed: 1.45, shots: [[-8, 0.45, [560, 350, 1.15]], [50, 0.5, [424, 432, 1.44]], [146, 0.5, [690, 300, 1.42]], [196, 0.5, [560, 350, 1.15]]], out: ['ring', 'ring'] },
  routines: { word: 'Consistency', ground: '#12b76a', clip: 'consistency', speed: 1.25, shots: [[-8, 0.45, [446, 262, 1.66]]], out: ['point', 'day'] },
  fitness: { word: 'Fitness', ground: '#ff3d55', clip: 'long-fitness', tilt: 1, speed: 1.05, shots: [[-34, 0.45, [838, 420, 1.7]], [-4, 0.5, [430, 262, 1.4]], [26, 0.5, [560, 330, 1.12]], [66, 0.5, [560, 350, 1.06]]], out: ['lift'] },
  parts: { word: 'Plugins', ground: '#12b5a6', clip: 'long-parts', speed: 1.2, shots: [[-8, 0.45, [480, 300, 1.22]]], out: ['flip'] },
  pages: { word: 'Tabs', ground: '#0aa5dd', clip: 'long-pages', tilt: 1, speed: 1.4, shots: [[-8, 0.45, [400, 250, 1.5]], [12, 0.5, [600, 375, 0.98]], [44, 0.45, [830, 470, 1.5]], [62, 0.5, [600, 375, 0.98]]], out: ['stripes'] },
  agents: { word: 'Agents', ground: '#d97757', clip: 'long-agents', speed: 1.3, shots: [[-8, 0.45, [548, 322, 1.5]]], out: ['flip'] },
};
const FROM = 1.0, BACK = 0.95;
const partOf = (name) => {
  const d = PARTS[name], key = () => pages[pg(d.clip)], rest = (o = {}) => REST(d.clip, { ...(d.tilt ? { yaw: 14, roll: -2.5 } : {}), ...o });
  const at = (f) => FROM + 0.36 + f / 25 / d.speed + (d.shots[0][0] < -20 ? 0.9 : 0);
  const film = (t) => {
    const n = key().frames.length, end = Math.round((at(n) + (d.hold ?? 0.15)) * 25) / 25, [how, where] = d.out;
    const spot = Array.isArray(where) ? where : where && key().boxes[where] && [key().boxes[where][0] + key().boxes[where][2] / 2, key().boxes[where][1] + key().boxes[where][3] / 2, key().boxes[where][2] / 2];
    const plain = (o) => g.text(d.word, M(o.v ?? flat, T(4 + (o.wx ?? 0), 118 + size * 0.42, -120)), { px: size, alpha: o.word ?? 1, spacing: -0.045 });
    const size = Math.min(310, Math.floor(1090 / (word(d.word, 100, '800', 'Bricolage', -0.045).w / 100)));
    const win = (p, v, ct, o = {}) => g.page(ct === 0 ? 'start' : pg(d.clip), M(v ?? flat, place(p)), { ct, r: 16, shadow: 1.5, line: 0.16, ...o });
    // what happens
    const now = (v, extra) => {
      let p = rest(), first = 0;
      d.shots.forEach(([f, dur, [x, y, s]], i) => { const e = seg(t, at(f) - (i ? 0 : 0), at(f) + dur, E.io); if (!i) first = e; p = tween(p, pose(d.clip, x, y, s), e); });
      if (extra) p = extra(p);
      plain({ v, word: 1 - first, wx: -260 * first }); win(p, v, Math.max(0, (T0 - at(0)) * d.speed));
      return p;
    };
    // the start again: it comes from below
    const again = (a, k = null, ground = true) => {
      const up = seg(t, a, a + 0.6, (x) => E.back(x, 1.0)), r = rest();
      g.mask(k); if (ground) g.bg(d.ground);
      plain({ word: seg(t, a, a + 0.2, E.out), wx: 130 * (d.tilt ? 1 : -1) * (1 - seg(t, a, a + 0.5, E.out)) });
      win(tween({ ...r, cy: 1250, s: r.s * 0.88, roll: r.roll * 5 }, r, up), null, 0); g.mask(null);
    };
    const u = t - end;
    g.bg(d.ground);
    if (u <= 0) return now();
    if (how === 'point') {
      const o = seg(u, 0, 0.35, E.in), close = (p) => tween(p, pose(d.clip, spot[0], spot[1], 9), o);
      if (u < 0.4) { const p = now(null, close); g.mask({ kind: 1, a: [p.cx + (spot[0] - p.x) * p.s, p.cy + (spot[1] - p.y) * p.s, mix(spot[2] * p.s, 1250, seg(u, 0.1, 0.4, E.in)), 0] }); g.bg(d.ground); g.mask(null); if (u > 0.1) again(end + 0.15, { kind: 1, a: [p.cx + (spot[0] - p.x) * p.s, p.cy + (spot[1] - p.y) * p.s, mix(spot[2] * p.s, 1250, seg(u, 0.1, 0.4, E.in)), 0] }); }
      else again(end + 0.15);
    } else if (how === 'whip' || how === 'lift') {
      const e = seg(u, 0, 0.62, E.whip), k = how === 'whip' ? [1, 0] : [0, 0.68], r = rest();
      now(M(shift(-1500 * k[0] * e, -1500 * k[1] * e), flat));
      const v = M(shift(1500 * k[0] * (1 - e), 1500 * k[1] * (1 - e)), flat); plain({ v }); win(r, v, 0);
    } else if (how === 'stripes') {
      const e = seg(u, 0, 0.4, E.io); if (e < 1) now();
      again(end + 0.05, e < 1 ? { kind: 3, a: [mix(-900, 1500, e), -60, mix(1900, -500, e), 0], b: [0.32, 0.947, 118, 0] } : null);
    } else if (how === 'ring') {
      const e = seg(u, 0.05, 0.4, E.in), q = spot ?? [600, 375, 90]; let p = null;
      if (e < 1) p = now(null, (p) => tween(p, { ...p, s: p.s * 1.5, x: q[0], y: q[1] }, seg(u, 0, 0.4, E.in)));
      if (p) { const [x, y] = [p.cx + (q[0] - p.x) * p.s, p.cy + (q[1] - p.y) * p.s], R = mix(q[2] * p.s, 1250, e); g.box(M(flat, T(x - R - 24, y - R - 24)), 2 * R + 48, 2 * R + 48, '#ff5a4d', { r: R + 24, alpha: seg(u, 0, 0.08, E.lin) }); if (u > 0.05) again(end + 0.1, { kind: 1, a: [x, y, R, 0] }); }
      else again(end + 0.1);
    } else if (how === 'drop') {
      const e = seg(u, 0, 0.4, E.in); if (e < 1) now(null, (p) => ({ ...p, cy: p.cy - 1100 * e, roll: 10 * e }));
      if (u > 0.2) again(end + 0.25, null, false);
    } else if (how === 'flip') {
      const e = seg(u, 0, 0.8, E.io), r = rest();
      let p = null; const half = e < 0.5; list.push = list.push;
      const last = d.shots.at(-1), a = pose(d.clip, ...last[2]); p = tween(a, r, e);
      plain({ word: seg(e, 0.4, 0.9, E.lin), wx: -260 * (1 - e) });
      win({ ...p, yaw: p.yaw + (half ? 180 * e : 180 * e - 180), s: p.s * (1 - 0.22 * Math.sin(Math.PI * e)) }, null, half ? 99 : 0);
    }
  };
  Object.defineProperty(film, 'length_', { get: () => Math.round((at(key().frames.length) + (d.hold ?? 0.15) + BACK) * 25) / 25 });
  return film;
};

/** Three phones: they stand next to each other, the middle one is used, and it turns round to its start. */
function phones(t) {
  const m = pages[pg('long-phone')], speed = 1.45, start = FROM + 0.45, end = Math.round((start + m.frames.length / 25 / speed) * 25) / 25, u = t - end;
  const near = seg(t, FROM, FROM + 0.55, E.io) * (1 - seg(u, 0, 0.7, E.io)), turn = seg(u, 0.05, 0.8, E.io), size = 310;
  g.bg('#4a45e6');
  g.text('Phone', M(flat, T(4 - 300 * near, 118 + size * 0.42, -120)), { px: size, alpha: 1 - seg(near, 0.1, 0.7, E.lin), spacing: -0.045 });
  const phone = (key, a, b, ct, spin = 0) => {
    const v = a.map((x, i) => mix(x, b[i], near)), [x, y, s, yaw, roll] = v, w = 375 * s, h = 750 * s, e = 11 * s;
    const q = M(flat, T(x, y, 0), RY(yaw + spin), RZ(roll), T(-w / 2, -h / 2));
    g.box(M(q, T(-e, 30 * s - e)), w + 2 * e, h + 2 * e, '#000000', { r: 54 * s, soft: 60 * s, alpha: 0.45 }); g.box(M(q, T(-e, -e)), w + 2 * e, h + 2 * e, '#0c0c10', { r: 50 * s, line: '#4a4a58', lineW: 1.8 * s });
    g.page(key, q, { w, ct, r: 40 * s, shadow: 0, line: 0 });
  };
  const half = turn < 0.5, ct = u > 0 ? (half ? 99 : 0) : Math.max(0, (T0 - start) * speed);
  phone(pg('phone-calendar'), [352, 590, 0.8, 16, -5], [70, 470, 1.12, 38, -3], 0);
  phone(pg('phone-canvas'), [1010, 590, 0.8, -16, 5], [1130, 470, 1.12, -38, 3], 0);
  phone(pg('long-phone'), [682, 560, 0.86, 0, 0], [600, 585, 1.5, 0, 0], ct, half ? 180 * turn : 180 * turn - 180);
}
Object.defineProperty(phones, 'length_', { get: () => { const n = pages[pg('long-phone')].frames.length; return Math.round((Math.round((FROM + 0.45 + n / 25 / 1.45) * 25) / 25 + 0.85) * 25) / 25; } });

const SCENES = { overview, phones, ...Object.fromEntries(Object.keys(PARTS).map((n) => [n, partOf(n)])) };
/** The clips of each film (clips.mjs). The overview needs them in both looks. */
const NEED = { overview: Object.keys(NAMES), phones: ['phone-calendar', 'phone-canvas', 'long-phone'], ...Object.fromEntries(Object.entries(PARTS).map(([n, d]) => [n, [d.clip]])) };
window.ready = (async () => {
  await document.fonts.load('800 100px Bricolage');
  const n = new URLSearchParams(location.search).get('film');
  if (n) for (const x of NEED[n]) await Promise.all(PARTS[n] ? [loadPage(pg(x)), loadPage(pg(x), 'start')] : n === 'phones' ? [loadPage(pg(x))] : [loadPage(pg(x)), loadPage(op(x))]);
  window.film = async (t, o) => { T0 = t; return render(SCENES[n], t, o); };
  return SCENES[n]?.length_;
})();
