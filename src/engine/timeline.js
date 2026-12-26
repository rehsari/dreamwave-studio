// Loop and frame arithmetic shared by every export. No DOM, no three.js.

export const VIDEO_FPS = 30;

// Seconds in one export loop: whole animation cycles, so the end meets the start. A full turn on its
// own takes 4 seconds; with an animation it takes as many whole cycles as come closest to that.
export function loopLength({ clip = 0, speed = 1, spin = false }) {
  const cycle = clip > 0 ? clip / Math.max(0.05, speed) : 0;
  if (!cycle) return 4;
  return spin ? cycle * Math.max(1, Math.round(4 / cycle)) : cycle;
}

export const frameCount = (seconds, fps) => Math.max(2, Math.round(seconds * fps));

// GIF stores each delay in whole hundredths of a second, so one rounded delay for every frame plays
// "15 fps" at 14.3 and makes the loop run long. Rounding the running total instead spreads the error
// (7, 6, 7, 7, 6…) and the whole loop lasts exactly as long as it should.
export function gifDelays(seconds, frames) {
  const at = (i) => Math.round(i / frames * seconds * 100);
  return Array.from({ length: frames }, (_, i) => Math.max(2, at(i + 1) - at(i)));
}
