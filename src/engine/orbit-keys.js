// Orbiting and zooming from the keyboard, as plain numbers so it can be tested without a browser.
const TURN = Math.PI / 24, ZOOM = 1.1, POLE = 0.01;
const MOVES = {
  ArrowLeft: [-TURN, 0, 1], ArrowRight: [TURN, 0, 1], ArrowUp: [0, -TURN, 1], ArrowDown: [0, TURN, 1],
  '+': [0, 0, 1 / ZOOM], '=': [0, 0, 1 / ZOOM], '-': [0, 0, ZOOM], '_': [0, 0, ZOOM],
};

// The camera's new position [x, y, z], or null when the key is not one of these.
export function orbitByKey(key, position, target, min, max) {
  if (!Object.hasOwn(MOVES, key)) return null;
  const [side, down, zoom] = MOVES[key], d = position.map((v, i) => v - target[i]);
  const far = Math.hypot(...d) || 1;
  const round = Math.atan2(d[0], d[2]) + side;
  const tilt = Math.min(Math.PI - POLE, Math.max(POLE, Math.acos(Math.min(1, Math.max(-1, d[1] / far))) + down));
  const r = Math.min(max, Math.max(min, far * zoom));
  return [target[0] + r * Math.sin(tilt) * Math.sin(round), target[1] + r * Math.cos(tilt), target[2] + r * Math.sin(tilt) * Math.cos(round)];
}
