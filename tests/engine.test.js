import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MACHINES, SCREENS, fitMachine, tapeClock } from '../src/engine/devices.js';
import { loopLength, frameCount, gifDelays } from '../src/engine/timeline.js';

test('machine pixels are whole numbers wherever they can be seen', () => {
  for (const machine of Object.keys(MACHINES)) for (const screen of ['flat', 'lcd']) {
    for (const [w, h] of [[1080, 1080], [864, 1080], [3640, 2048], [480, 480], [375, 430], [40, 30]]) {
      const { lw, lh, cell } = fitMachine({ machine, screen }, w, h);
      assert.ok(Number.isInteger(cell) && cell >= 1, `${machine}/${screen} ${w}x${h}: cell ${cell}`);
      assert.ok(lw * cell >= w && lh * cell >= h, 'the picture covers the output');
      assert.ok((lw - 1) * cell < w && (lh - 1) * cell < h, 'with less than one pixel to trim');
    }
  }
});

test('a CRT always gets the exact line count', () => {
  for (const [machine, m] of Object.entries(MACHINES)) for (const h of [360, 1080, 1576]) {
    assert.equal(fitMachine({ machine, screen: 'crt' }, h, h).lh, m.lines);
  }
});

test('unknown devices fall back instead of throwing', () => {
  assert.ok(fitMachine({ machine: 'nope', screen: 'nope' }, 100, 100).lh > 0);
  assert.ok(SCREENS.crt);
});

test('tape motion at the end of a loop is where it started', () => {
  const near = (a, b, turn) => { const d = Math.abs(a - b) % turn; return Math.min(d, turn - d) < 1e-6; };
  for (const loop of [0.4, 1.3, 4, 8.8, 20]) {
    const a = tapeClock(0, loop), b = tapeClock(loop, loop);
    assert.equal(a.field, b.field);
    assert.ok(near(a.band, b.band, 1));
    assert.ok(near(a.wanderA, b.wanderA, Math.PI * 2) && near(a.wanderB, b.wanderB, Math.PI * 2));
  }
});

test('loops hold whole animation cycles', () => {
  assert.equal(loopLength({}), 4);
  assert.equal(loopLength({ clip: 8.8 }), 8.8);
  assert.equal(loopLength({ clip: 8.8, spin: true }), 8.8);
  assert.equal(loopLength({ clip: 1.5, spin: true }), 4.5);
  assert.equal(loopLength({ clip: 2, speed: 2 }), 1);
});

test('GIF delays add up to the real loop length', () => {
  for (const fps of [12, 15, 24]) for (const seconds of [1, 4, 8.8]) {
    const n = frameCount(seconds, fps), d = gifDelays(seconds, n);
    assert.equal(d.length, n);
    assert.equal(d.reduce((a, b) => a + b, 0), Math.round(seconds * 100), `${fps} fps, ${seconds}s`);
    assert.ok(Math.max(...d) - Math.min(...d) <= 1, 'evenly spread');
  }
});
