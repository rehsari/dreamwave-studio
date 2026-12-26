/*
  Signal chain (V2 prototype): Machine -> Tape -> Screen.

  The classic look runs every effect in one shader, in an order no real device had. Here each stage
  is its own pass, in the order the picture really travelled:

    machine  the console or handheld draws the picture at its own fixed resolution and color depth
    tape     the picture becomes a signal: soft luma, smeared chroma, jitter, noise, dropouts
    screen   the signal is shown on something: a flat capture, a CRT, a handheld LCD

  Two rules hold the design together:
  - Resolution belongs to the machine, not to the window. The screen stage does all the enlarging,
    by whole numbers wherever single pixels are visible.
  - Nothing here keeps its own time. The caller passes `t`, and for exports the loop length, so the
    same moment always renders the same picture and a loop's last frame leads into its first.
*/
import * as THREE from 'three';
import { GB_SHADES, TAPES, SCREENS, pick, machineOf, fitMachine, tapeClock } from './devices.js';
import { TapeOverlay } from './overlay.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const COMMON = `
  precision highp float; precision highp int; varying vec2 vUv;
  const vec3 LUMA = vec3(0.299, 0.587, 0.114);
  const mat3 toYIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
  const mat3 fromYIQ = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
  float hash(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
  // noise along a scanline: smooth in x, unrelated between lines and fields
  float streak(float x, float line, float seed){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(hash(vec3(i, line, seed)), hash(vec3(i + 1.0, line, seed)), f) - 0.5; }
`;

const MACHINE_FRAG = COMMON + `
  uniform sampler2D tScene; uniform int kind; uniform float amt; uniform vec3 shades[4];
  uniform sampler2D tOverlay; uniform float overlay;
  vec3 toSRGB(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
  float bayer2(vec2 a){ a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a){ return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  void main(){
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec4 s = texelFetch(tScene, p, 0);
    vec3 c = toSRGB(s.rgb);
    if (kind == 1) {
      // The console's own dither matrix, added in 8-bit steps before dropping to 5 bits a channel.
      const mat4 D = mat4(-4.0, 2.0, -3.0, 3.0,  0.0, -2.0, 1.0, -1.0,  -3.0, 3.0, -4.0, 2.0,  1.0, -1.0, 0.0, -2.0);
      vec3 v = clamp(floor(c * 255.0 + 0.5) + D[p.x & 3][p.y & 3] * amt * 2.0, 0.0, 255.0);
      vec3 five = floor(v / 8.0);
      c = (five * 8.0 + floor(five / 4.0)) / 255.0;
    } else if (kind == 2) {
      float l = clamp((dot(c, LUMA) - 0.5) * 1.15 + 0.5, 0.0, 1.0);
      float th = mix(0.5, bayer4(gl_FragCoord.xy), amt);
      c = shades[int(clamp(floor(l * 3.0 + th), 0.0, 3.0))];
    }
    float a = clamp(s.a, 0.0, 1.0);
    if (overlay > 0.5) {
      // Cut the text to whole pixels, in the machine's own lightest and darkest colors.
      vec4 o = texelFetch(tOverlay, p, 0);
      if (o.a > 0.5) { float lit = step(0.5, o.r); c = kind == 2 ? (lit > 0.5 ? shades[3] : shades[0]) : vec3(lit * 0.95); a = 1.0; }
    }
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), a);
  }`;

const TAPE_FRAG = COMMON + `
  uniform sampler2D tIn; uniform int kind; uniform float amt, lines, aspect, seed, field, band; uniform vec2 wander;
  void main(){
    float ln = floor(vUv.y * lines), y = (ln + 0.5) / lines;
    float u = 1.0 / (240.0 * aspect);              // one pixel of a 240-line picture, in uv
    float fs = field + seed * 131.0;
    float vhs = kind == 2 ? 1.0 : 0.0, near = 0.0;
    vec2 uv = vec2(vUv.x, y);

    if (kind == 2) {
      // Timebase error: each line starts a little early or late, over a slow drift.
      float drift = sin(y * 9.0 + wander.x + seed) + 0.5 * sin(y * 23.0 - wander.y + seed * 2.0);
      float off = (hash(vec3(ln, fs, 1.0)) - 0.5) * 0.65 + drift * 0.45;
      // Tracking band rolling through the picture.
      near = 1.0 - smoothstep(0.0, 0.045, abs(fract(y - band + seed * 0.37 + 0.5) - 0.5));
      off += near * (hash(vec3(ln, fs, 2.0)) - 0.25) * 9.0;
      // Head switching: the last few lines of every VHS field tear sideways.
      float tear = 1.0 - smoothstep(0.0, 7.0, ln * 240.0 / lines);
      off += tear * (6.0 + 12.0 * hash(vec3(ln, fs, 3.0)));
      uv.x += off * u * amt * 1.6;
    }

    // Luma keeps some detail; chroma gets a fraction of the bandwidth, so it smears and lags right.
    float sy = u * (vhs > 0.5 ? 1.5 : 0.7) * amt, sc = u * (vhs > 0.5 ? 6.5 : 2.6) * amt;
    float lag = u * (vhs > 0.5 ? 2.4 : 0.8) * amt;
    float Y = 0.0, wide = 0.0, a = 0.0, w1 = 0.0, w2 = 0.0; vec2 iq = vec2(0.0);
    for (int k = -4; k <= 4; k++) {
      float d = float(k) * 0.5, w = exp(-0.5 * d * d);
      vec4 t = texture2D(tIn, vec2(uv.x + d * sy, y));
      Y += dot(t.rgb, LUMA) * w; a += t.a * w; w1 += w;
    }
    for (int k = -6; k <= 6; k++) {
      float d = float(k) * 0.36, w = exp(-0.5 * d * d), x = uv.x - lag + d * sc;
      vec3 q = toYIQ * (texture2D(tIn, vec2(x, y)).rgb * 0.6 + texture2D(tIn, vec2(x, y + 1.0 / lines)).rgb * 0.4);
      iq += q.yz * w; w2 += w;
      wide += dot(texture2D(tIn, vec2(uv.x + d * sc * 0.5, y)).rgb, LUMA) * w;
    }
    Y /= w1; a /= w1; iq /= w2; wide /= w2;
    Y += (Y - wide) * 0.42 * amt;                  // the deck's sharpening, which leaves halos on edges

    float px = vUv.x / u;
    if (kind == 2) {
      Y += streak(px * 0.45, ln, fs) * (0.10 + near * 0.35) * amt;
      iq += vec2(streak(px * 0.07, floor(ln * 0.5), fs + 5.0), streak(px * 0.07, floor(ln * 0.5), fs + 9.0)) * 0.085 * amt;
      // Dropouts: missing oxide reads as a short white scratch along one line.
      float start = hash(vec3(ln, fs, 6.0)) * 1.2 - 0.1, len = 0.02 + 0.10 * hash(vec3(ln, fs, 7.0));
      float hit = step(1.0 - 0.006 * amt - near * 0.10 * amt, hash(vec3(ln, fs, 8.0)));
      Y += hit * smoothstep(start, start + 0.004, vUv.x) * (1.0 - smoothstep(start, start + len, vUv.x)) * 0.8;
      Y = mix(Y, 0.04 + Y * 0.93, amt); iq *= 1.0 - 0.06 * amt;
    } else {
      // Dot crawl: color leaking into brightness as a checker that walks along strong colors.
      Y += cos(3.14159 * (floor(px) + ln + field)) * length(iq) * 0.10 * amt;
      Y += streak(px, ln, fs) * 0.025 * amt;
    }
    gl_FragColor = vec4(clamp(fromYIQ * vec3(Y, iq), 0.0, 1.0), a);
  }`;

const SCREEN_FRAG = COMMON + `
  uniform sampler2D tMachine, tSignal; uniform int kind; uniform float amt, cell, signal, transparent;
  uniform vec2 outRes, native; uniform vec3 gap; uniform float gapMix;
  vec3 lin(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }
  vec4 dot4(float x, float row){ return texelFetch(tMachine, ivec2(clamp(vec2(x, row), vec2(0.0), native - 1.0)), 0); }
  // One point on one machine line. x is in machine pixels.
  vec4 at(float x, float row){
    if (signal > 0.5) return texture2D(tSignal, vec2(x / native.x, (clamp(row, 0.0, native.y - 1.0) + 0.5) / native.y));
    float i = floor(x - 0.5), f = x - 0.5 - i;
    return mix(dot4(i, row), dot4(i + 1.0, row), smoothstep(0.15, 0.85, f));
  }
  vec4 crt(){
    vec2 cc = vUv * 2.0 - 1.0; float bend = 0.13 * amt;
    cc *= (1.0 + dot(cc, cc) * bend) / (1.0 + bend);     // the middle of each edge stays put
    vec2 uv = cc * 0.5 + 0.5, p = uv * native;
    // Two nearest scanlines, each a beam that widens with brightness.
    float base = floor(p.y - 0.5), zoom = outRes.y / native.y;
    float lines = amt * smoothstep(1.6, 3.2, zoom);      // too few output rows to draw gaps: fade them
    vec3 c = vec3(0.0); float a = 0.0;
    for (int k = 0; k < 2; k++) {
      float row = base + float(k), d = abs(p.y - row - 0.5);
      vec4 s = at(p.x, row); vec3 l = lin(s.rgb);
      vec3 sig = mix(vec3(0.27), vec3(0.46), sqrt(l));
      c += l * mix(vec3(1.0 - d), exp(-0.5 * d * d / (sig * sig)) * 1.12, lines);
      a += s.a * (1.0 - d);
    }
    // Phosphor stripes sit on the glass, so they bend with it. A cosine avoids aliasing at small sizes.
    float pitch = max(3.0, outRes.y / 340.0);
    vec3 stripe = 1.0 + 0.95 * cos(6.28318 * (uv.x * outRes.x / pitch - vec3(0.0, 0.3333, 0.6667)));
    c *= mix(vec3(1.0), stripe, 0.42 * amt);
    // Halation: bright areas scatter inside the glass.
    vec3 h = vec3(0.0);
    for (int k = 0; k < 16; k++) {
      float t = float(k) * 2.39996, r = sqrt(float(k) + 0.5) * 1.9 * native.y / 240.0;
      vec2 q = p + vec2(cos(t), sin(t)) * r;
      h += lin(at(q.x, floor(q.y)).rgb);
    }
    c += h / 16.0 * 0.20 * amt;
    c *= 1.0 - 0.22 * amt * dot(cc, cc) * 0.5;
    // The stripes and glow push highlights past white. Roll them off by the brightest channel, so
    // skin stays skin-colored instead of clipping.
    float peak = max(max(c.r, c.g), max(c.b, 1e-4)), over = max(peak - 0.6, 0.0) / 0.4;
    c *= (min(peak, 0.6) + 0.4 * (1.0 - exp(-over))) / peak;
    vec2 e = 1.0 - smoothstep(vec2(1.0) - 5.0 / outRes, vec2(1.0), abs(cc));
    float glass = mix(1.0, e.x * e.y, step(0.001, amt));
    return vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)) * glass, clamp(a, 0.0, 1.0) * glass);
  }
  void main(){
    vec4 c;
    if (kind == 1) c = crt();
    else {
      vec2 frag = floor(gl_FragCoord.xy), q = mod(frag, cell), p = floor(frag / cell);
      c = signal > 0.5 ? at((frag.x + 0.5) / cell, p.y) : dot4(p.x, p.y);
      if (kind == 2 && cell > 2.5 && (q.x > cell - 1.5 || q.y < 0.5)) c.rgb = mix(c.rgb, gap, gapMix * amt);
    }
    gl_FragColor = vec4(c.rgb, mix(1.0, c.a, transparent));
  }`;

export class SignalChain {
  constructor() {
    const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
    });
    this.machine = pass(MACHINE_FRAG, { tScene: null, tOverlay: null, overlay: 0, kind: 0, amt: 0.5, shades: GB_SHADES.map(c => new THREE.Vector3(...c).divideScalar(255)) });
    this.tape = pass(TAPE_FRAG, { tIn: null, kind: 0, amt: 0.5, lines: 240, aspect: 1, seed: 0, field: 0, band: 0, wander: new THREE.Vector2() });
    this.screen = pass(SCREEN_FRAG, { tMachine: null, tSignal: null, kind: 0, amt: 0.5, cell: 1, signal: 0, transparent: 0,
      outRes: new THREE.Vector2(), native: new THREE.Vector2(), gap: new THREE.Vector3(), gapMix: 0 });
    this.overlay = new TapeOverlay();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.machine);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false };
    const linear = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.rtMachine = new THREE.WebGLRenderTarget(2, 2, nearest);
    this.rtTape = [0, 1].map(() => new THREE.WebGLRenderTarget(2, 2, linear));
  }

  draw(renderer, material, target) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  // sceneTarget holds the 3D scene in linear light, already at the size fitMachine gave.
  // osd, when given, is the state of the tape text: { paused, time }.
  render(renderer, sceneTarget, S, { t, loop = 0, transparent = 0, osd = null }) {
    const m = machineOf(S), tape = pick(TAPES, S.tape), scr = pick(SCREENS, S.screen);
    const out = renderer.getDrawingBufferSize(new THREE.Vector2());
    const { lw, lh, cell } = fitMachine(S, out.x, out.y);

    this.rtMachine.setSize(lw, lh);
    const mu = this.machine.uniforms;
    mu.tScene.value = sceneTarget.texture; mu.kind.value = m.kind; mu.amt.value = +S.machineAmt;
    mu.overlay.value = osd ? 1 : 0;
    if (osd) mu.tOverlay.value = this.overlay.update(lw, lh, osd);
    this.draw(renderer, this.machine, this.rtMachine);

    let signal = null;
    if (tape.kind && +S.tapeAmt > 0) {
      // Three samples per machine pixel, so a line can shift by less than a pixel.
      const sw = Math.min(lw * 3, 2048);
      this.rtTape.forEach(r => r.setSize(sw, lh));
      const u = this.tape.uniforms, c = tapeClock(t, loop);
      u.kind.value = tape.kind; u.amt.value = +S.tapeAmt; u.lines.value = lh; u.aspect.value = lw / lh;
      u.field.value = c.field; u.band.value = c.band; u.wander.value.set(c.wanderA, c.wanderB);
      // A copy of a copy really is one: the finished tape is played into the next recording.
      const copies = tape.kind === 2 ? Math.max(1, Math.round(+S.copies) || 1) : 1;
      let from = this.rtMachine;
      for (let i = 0; i < copies; i++) {
        const to = this.rtTape[i % 2];
        u.tIn.value = from.texture; u.seed.value = i;
        this.draw(renderer, this.tape, to);
        from = to;
      }
      signal = from;
    }

    const s = this.screen.uniforms;
    s.tMachine.value = this.rtMachine.texture; s.tSignal.value = (signal || this.rtMachine).texture; s.signal.value = signal ? 1 : 0;
    s.kind.value = scr.kind; s.amt.value = +S.screenAmt; s.cell.value = cell; s.transparent.value = transparent;
    s.outRes.value.copy(out); s.native.value.set(lw, lh);
    // Between a Game Boy's dots you see the bare panel; behind a color LCD's dots it is dark.
    if (m.kind === 2) { s.gap.value.set(...GB_SHADES[3]).divideScalar(255); s.gapMix.value = 0.8; }
    else { s.gap.value.set(0, 0, 0); s.gapMix.value = 0.6; }
    this.draw(renderer, this.screen, null);
  }
}
