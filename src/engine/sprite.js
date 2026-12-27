/*
  Sprite look: redraws the model the way a Game Boy Color artist would have, in a few flat colors.

  An artist spends a small palette on form rather than on surface: one light, a shadow tone and a
  highlight for each color, and a line around everything. So this look needs to know the model, not
  only its picture:

    study    once per model: the round form behind its few faces, and its main colors (model-study.js)
    shape    the model alone, drawn as surface direction (rgb) and distance from the camera (a)
    draw     light and cast shadows from that shape, cut into the palette with hard edges, and lines
    tidy     single stray pixels take the color around them, as no artist would have left them

  The light belongs to the camera, not to the scene, so a turning model is always lit from the same
  side, as every frame of a sprite was. Pixels that aren't the model pass through untouched.
*/
import * as THREE from 'three';
import { SPRITE_LIGHTS, SPRITE_EDGES, LIGHTNESS, mainColors, spritePalette, labOf, toLinear } from './sprite-colors.js';
import { softNormals, surfaceColors } from './model-study.js';
import { shapeUniforms } from './materials.js';

const MAX = 8;
// The model is looked at this many times finer than it is drawn, so a thin eyelid is never missed.
export const FINER = 3;
const HEAD = `
  precision highp float; precision highp int;
  uniform sampler2D tScene, tShape; uniform ivec2 size;
  vec4 shape(ivec2 p){ return p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y ? vec4(0.0) : texelFetch(tShape, p * ${FINER} + ${FINER >> 1}, 0); }
  ivec2 side(int i){ return i == 0 ? ivec2(1, 0) : i == 1 ? ivec2(-1, 0) : i == 2 ? ivec2(0, 1) : ivec2(0, -1); }
`;
const DRAW_FRAG = HEAD + `
  uniform vec2 lens; uniform vec3 toLight; uniform float amt, reach, drawn; uniform int own, edge, count;
  uniform vec3 colors[4], ramps[${MAX * 4}], labs[${MAX}], owned[${MAX}];
  const vec3 LUMA = vec3(0.299, 0.587, 0.114);
  vec3 toSRGB(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
  vec3 toLinear(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  vec3 lab(vec3 c){   // from linear light; the same measure as labOf()
    vec3 q = pow(max(mat3(0.4122214708, 0.2119034982, 0.0883024619, 0.5363325363, 0.6806995451, 0.2817188376, 0.0514459929, 0.1073969566, 0.6299787005) * c, 0.0), vec3(1.0 / 3.0));
    return vec3(${LIGHTNESS} * dot(q, vec3(0.2104542553, 0.7936177850, -0.0040720468)), dot(q, vec3(1.9779984951, -2.4285922050, 0.4505937099)), dot(q, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
  }
  vec4 scene(ivec2 p){ return texelFetch(tScene, p * ${FINER} + ${FINER >> 1}, 0); }
  vec3 place(vec2 p, float z){ return vec3((p / vec2(size) * 2.0 - 1.0) * lens * z, -z); }   // pixel to camera space
  // Which of the model's main colors a pixel belongs to. Its neighbours vote too, so a blurred edge
  // between two colors never turns into a third one.
  int colorAt(ivec2 p){
    float votes[${MAX}]; for (int k = 0; k < ${MAX}; k++) votes[k] = 0.0;
    float z = shape(p).a;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 q = p + ivec2(x, y); float d = shape(q).a; if (d <= 0.0 || abs(d - z) > reach * 0.3) continue;
      vec3 c = lab(scene(q).rgb); int best = 0; float near = 1e6;
      for (int k = 0; k < count; k++) { vec3 e = c - labs[k]; float v = dot(e, e); if (v < near) { near = v; best = k; } }
      votes[best] += x == 0 && y == 0 ? 2.2 : 1.0;
    }
    int best = 0; for (int k = 1; k < count; k++) if (votes[k] > votes[best]) best = k;
    return best;
  }
  vec3 line(ivec2 p){
    if (edge == 0) return colors[0];
    return own == 1 ? ramps[colorAt(p) * 4] : colors[1];
  }
  void main(){
    ivec2 p = ivec2(gl_FragCoord.xy), nearest = p;
    vec4 back = scene(p), s = shape(p);
    // The nearest surface among the four neighbours: a line goes on the far side of a step in depth.
    float front = 1e6;
    for (int i = 0; i < 4; i++) { float z = shape(p + side(i)).a; if (z > 0.0 && z < front) { front = z; nearest = p + side(i); } }
    if (s.a <= 0.0) {
      gl_FragColor = front < 1e5 && edge != 2 ? vec4(toLinear(line(nearest)), 1.0) : back;
      return;
    }
    vec3 n = normalize(s.rgb * 2.0 - 1.0), L = normalize(toLight), c = toSRGB(back.rgb);
    float lum = dot(c, LUMA), under = 0.0, mark = 0.0;
    if (drawn > 0.5) {
      // Painted darker than its surroundings: eyes, a mouth, a print. An artist never leaves those out.
      float around = 0.0, w = 0.0;
      for (int y = -4; y <= 4; y++) for (int x = -4; x <= 4; x++) {
        ivec2 q = p + ivec2(x, y); float d = shape(q).a;
        if (d <= 0.0 || abs(d - s.a) > reach * 0.3) continue;
        around += dot(toSRGB(scene(q).rgb), LUMA); w += 1.0;
      }
      around /= w; under = (around - lum) / max(around, 0.08);
      // How much of this pixel is such a mark: a third of it is enough to draw it.
      for (int y = 0; y < ${FINER}; y++) for (int x = 0; x < ${FINER}; x++) {
        ivec2 q = p * ${FINER} + ivec2(x, y); float d = texelFetch(tShape, q, 0).a;
        if (d > 0.0 && abs(d - s.a) < reach * 0.3 && dot(toSRGB(texelFetch(tScene, q, 0).rgb), LUMA) < around * 0.62) mark += 1.0 / ${FINER * FINER}.0;
      }
    }
    float light = max(dot(n, L), 0.0);
    // Cast shadows: walk from the surface towards the light and see whether something is in the way.
    vec3 from = place(gl_FragCoord.xy, s.a) + n * reach * 0.03;
    float shade = 0.0;
    for (int i = 1; i <= 14; i++) {
      vec3 q = from + L * reach * float(i) / 14.0;
      vec2 at = (q.xy / (-q.z * lens) * 0.5 + 0.5) * vec2(size);
      float z = shape(ivec2(floor(at))).a, gap = -q.z - z;
      if (z > 0.0 && gap > reach * 0.04 && gap < reach * 0.9) shade = 1.0;
    }
    light *= 1.0 - shade * mix(0.35, 0.85, amt);
    bool crease = edge != 2 && s.a - front > reach * 0.22;
    vec3 ink;
    if (own == 1) {
      // The color is already chosen, so only the light and painted shading decide between its three tones.
      int k = colorAt(p); float base = max(dot(owned[k], LUMA), 0.05);
      float tone = (0.22 + light) * mix(1.0, clamp(lum / base, 0.55, 1.25), 0.55 * drawn);
      int i = tone > 1.08 ? 2 : tone > mix(0.28, 0.58, amt) ? 1 : 0;
      ink = ramps[k * 4 + 1 + i];
      if (mark > mix(0.90, -0.24, amt) && base > 0.45) ink = colors[0];      // on light skin or cloth a dark mark is drawn as a line
      else if (under > mix(0.30, 0.16, amt)) ink = ramps[k * 4 + 1];
    } else {
      float tone = (0.16 + light) * mix(0.30, 1.22, smoothstep(0.0, 0.85, lum));
      int i = tone > 1.04 ? 3 : tone > mix(0.44, 0.62, amt) ? 2 : tone > mix(0.10, 0.30, amt) ? 1 : 0;
      if (drawn > 0.5) {
        i = max(i, lum > 0.22 ? 1 : 0);                                // only what is painted dark goes black
        if (under > mix(0.50, 0.32, amt)) i = 0; else if (under > mix(0.24, 0.15, amt)) i = max(i - 1, 0);
      }
      ink = colors[i];
    }
    if (crease) ink = line(p);
    gl_FragColor = vec4(toLinear(ink), 1.0);
  }`;

// tScene is the drawing here. A pixel with no like among its eight neighbours is noise, not detail,
// unless it is as dark as the lines.
const TIDY_FRAG = HEAD + `
  uniform vec3 dark;
  void main(){
    ivec2 p = ivec2(gl_FragCoord.xy); vec4 c = texelFetch(tScene, p, 0); gl_FragColor = c;
    if (shape(p).a <= 0.0 || distance(c.rgb, dark) < 0.002) return;      // one dark pixel can be a whole eye
    vec4 near[8]; int n = 0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      ivec2 q = p + ivec2(x, y); vec4 o = shape(q).a > 0.0 ? texelFetch(tScene, q, 0) : vec4(-1.0);
      if (distance(o, c) < 0.002) return;
      near[n++] = o;
    }
    int best = 0;
    for (int i = 0; i < 8; i++) { if (near[i].a < 0.0) continue; int same = 0; for (int j = 0; j < 8; j++) if (distance(near[i], near[j]) < 0.002) same++; if (same > best) { best = same; gl_FragColor = near[i]; } }
  }`;

const vec = (c) => new THREE.Vector3(...c).divideScalar(255);

export class SpriteLook {
  constructor() {
    const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])) });
    const many = (n) => Array.from({ length: n }, () => new THREE.Vector3());
    this.draw = pass(DRAW_FRAG, { tScene: null, tShape: null, size: new THREE.Vector2(), lens: new THREE.Vector2(), toLight: new THREE.Vector3(), amt: 0.5, reach: 1, drawn: 0,
      own: 0, edge: 0, count: 1, colors: many(4), ramps: many(MAX * 4), labs: many(MAX), owned: many(MAX) });
    this.tidy = pass(TIDY_FRAG, { dark: new THREE.Vector3(), tScene: null, tShape: null, size: new THREE.Vector2() });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.draw); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const sharp = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.shape = new THREE.WebGLRenderTarget(2, 2, sharp);
    [this.drawing, this.out] = [0, 1].map(() => new THREE.WebGLRenderTarget(2, 2, { ...sharp, depthBuffer: false }));
    this.studied = null; this.samples = null; this.palettes = new Map();
  }

  // The model's main colors, most common first, as [r, g, b] in 0..255.
  paletteOf(model, meshes, tints) {
    if (this.studied !== model) { this.studied = model; this.palettes.clear(); this.samples = null; meshes.forEach(m => softNormals(m.geometry)); }
    if (!this.palettes.has(tints)) { this.samples = this.samples || surfaceColors(meshes); this.palettes.set(tints, mainColors(this.samples, tints)); }
    return this.palettes.get(tints);
  }

  // picture is the finished scene, FINER times the size of what comes back; meshes are the model's, each with userData.shape. height is the
  // model's own, so shadows reach equally far on a coin and on a castle.
  render(renderer, camera, root, meshes, picture, S, { model, height, textured, imported }) {
    const w = picture.width / FINER, h = picture.height / FINER, was = meshes.map(m => m.material), main = this.paletteOf(model, meshes, Math.min(MAX, +S.spriteTints || 6));
    this.shape.setSize(picture.width, picture.height);
    for (const t of [this.drawing, this.out]) t.setSize(w, h);
    const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    meshes.forEach(m => { m.material = m.userData.shape; });
    shapeUniforms.uSoft.value = textured ? 1 : 0;       // a plain model says its form with its faces, so they stay
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.shape); renderer.render(root, camera);
    renderer.setClearColor(clear, alpha);
    meshes.forEach((m, i) => { m.material = was[i]; });

    const u = this.draw.uniforms, set = spritePalette(S.sprite, main, { imported, plain: !textured }), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    u.lens.value.set(tan * camera.aspect, tan); u.toLight.value.set(...(SPRITE_LIGHTS[S.spriteLight] || SPRITE_LIGHTS.left).dir);
    u.amt.value = +S.machineAmt; u.reach.value = height * 0.16; u.drawn.value = textured ? 1 : 0;
    u.own.value = set.own ? 1 : 0; u.edge.value = (SPRITE_EDGES[S.spriteEdge] || SPRITE_EDGES.black).kind; u.count.value = main.length;
    set.colors.forEach((c, i) => u.colors.value[i].copy(vec(c)));
    main.forEach((c, k) => { u.labs.value[k].set(...labOf(c)); u.owned.value[k].copy(vec(c)); });
    set.ramps.flat().forEach((c, i) => u.ramps.value[i].copy(vec(c)));
    this.tidy.uniforms.dark.value.set(...set.colors[0].map(v => toLinear(v / 255)));
    this.pass(renderer, this.draw, picture, this.drawing);
    this.pass(renderer, this.tidy, this.drawing, this.out);
    return this.out;
  }
  pass(renderer, material, from, to) {
    const u = material.uniforms; u.tScene.value = from.texture; u.tShape.value = this.shape.texture; u.size.value.set(to.width, to.height);
    this.quad.material = material; renderer.setRenderTarget(to); renderer.render(this.scene, this.camera);
  }
}
