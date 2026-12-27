// The plain math behind blinking: when each eye picture shows, and where two pictures differ.
const BETWEEN = 0.07, SHUT = 0.1;   // seconds; both survive a 15 fps GIF
const SHORTEST_LOOP = 1.5;          // any shorter and one blink per loop looks like a twitch
const noise = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// Which picture shows at time t: 0 is open, `stages` is shut. Blinks are a little irregular, but the same
// time always gives the same eyes. With a loop length the last blink ends before the loop does.
export function eyesAt(t, { stages, every, loop = 0 }) {
  if (!stages || (loop && loop < SHORTEST_LOOP)) return 0;
  const count = loop ? Math.max(1, Math.round(loop / every)) : 0, cycle = loop ? loop / count : every;
  const k = Math.floor(t / cycle);
  let u = t - k * cycle - cycle * (0.3 + 0.4 * noise(count ? k % count : k));
  if (u < 0) return 0;
  for (let i = 1; i < stages * 2; i++) {
    const stage = i <= stages ? i : stages * 2 - i;
    u -= stage === stages ? SHUT : BETWEEN;
    if (u < 0) return stage;
  }
  return 0;
}

// Where two pictures of the same size (RGBA) differ: how many pixels, and the box around them.
export function changed(a, b, w, h, least = 48) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
    if (Math.abs(a[o] - b[o]) + Math.abs(a[o + 1] - b[o + 1]) + Math.abs(a[o + 2] - b[o + 2]) <= least) continue;
    count++;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { count, box: count ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null };
}
