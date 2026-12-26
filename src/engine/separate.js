/*
  Subject separation: keeps the model readable when the floor or backdrop behind it is busy.

  With only four shades, or a dozen characters, dark legs and dark floor tiles become the same thing.
  Handheld artists answered that with a quiet ground behind the sprite and a dark outline around it.
  This does the same to the finished 3D picture, before either look sees it:

    mask     the scene is drawn once more without the model; any pixel that differs belongs to it
    blur     how close each pixel is to the model, and how bright the model is around there
    combine  behind the model only: soften the pattern, move its brightness away from the model's,
             and draw a one-pixel dark outline. The model's own pixels are never touched.
*/
import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const COMMON = `
  precision highp float; varying vec2 vUv;
  uniform sampler2D tFull, tBack, tFullDepth, tBackDepth;
  float bright(vec3 c){ return pow(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0), 1.0 / 2.2); }
  // Depth finds the model, color catches see-through parts that leave no depth. Both pictures are
  // drawn the same way, so everything else matches exactly.
  float subject(vec2 uv){
    vec4 d = abs(texture2D(tFull, uv) - texture2D(tBack, uv));
    return max(step(1e-6, abs(texture2D(tFullDepth, uv).x - texture2D(tBackDepth, uv).x)), step(0.004, max(max(d.r, d.g), max(d.b, d.a))));
  }`;

// r: model brightness, g: model, b: ground brightness, a: ground
const MASK_FRAG = COMMON + `
  uniform vec2 texel;
  void main(){
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 uv = vUv + (vec2(i & 1, i >> 1) - 0.5) * 0.5 * texel;
      float m = subject(uv); vec4 back = texture2D(tBack, uv);
      sum += vec4(bright(texture2D(tFull, uv).rgb) * m, m, bright(back.rgb) * back.a, back.a);
    }
    gl_FragColor = sum / 4.0;
  }`;

const BLUR_FRAG = `precision highp float; varying vec2 vUv; uniform sampler2D tIn; uniform vec2 dir;
  void main(){
    vec4 sum = vec4(0.0); float w = 0.0;
    for (int i = -10; i <= 10; i++) { float d = float(i) / 4.5, g = exp(-0.5 * d * d); sum += texture2D(tIn, vUv + dir * float(i)) * g; w += g; }
    gl_FragColor = sum / w;
  }`;

const COMBINE_FRAG = COMMON + `
  uniform sampler2D tNear, tWide; uniform vec2 px; uniform float amt, dim;
  void main(){
    vec4 c = texture2D(tFull, vUv);
    gl_FragColor = c;
    if (c.a <= 0.0 || subject(vUv) > 0.5) return;       // the model itself, or nothing at all
    vec4 n = texture2D(tNear, vUv);
    float near = smoothstep(0.0, 0.42, n.g), own = n.r / max(n.g, 1e-3), ground = n.b / max(n.a, 1e-3);
    float was = bright(c.rgb);
    // Quieter everywhere, quietest right behind the model.
    float now = mix(was, ground, amt * (0.25 + 0.6 * near));
    // Away from the model's brightness: the way the ground already leans, and lighter behind dark
    // parts, which have no room below them. Decided over a wide area, so it never flips within a limb.
    vec4 wide = texture2D(tWide, vUv);
    float ownW = wide.r / max(wide.g, 1e-3), groundW = wide.b / max(wide.a, 1e-3);
    float way = dim > 0.5 ? -1.0 : clamp(((0.6 - ownW) * 1.5 + groundW - ownW) / 0.25, -1.0, 1.0);
    // Only as far as it takes: ground that is already dark, or already light, is left alone.
    float goal = way < 0.0 ? min(now, max(own - 0.5 * amt, dim > 0.5 ? 0.0 : 0.22)) : max(now, min(own + 0.5 * amt, 0.85));
    now = mix(now, goal, abs(way) * near);
    // The outline: only on the ground's side, so it never eats into the model.
    float edge = max(max(subject(vUv + vec2(px.x, 0.0)), subject(vUv - vec2(px.x, 0.0))), max(subject(vUv + vec2(0.0, px.y)), subject(vUv - vec2(0.0, px.y))));
    now = mix(clamp(now, 0.0, 1.0), 0.06, edge * smoothstep(0.0, 0.5, amt));
    // Shift brightness and keep the hue; a pure multiply could not lift a black tile.
    vec3 p = pow(max(c.rgb, 0.0), vec3(1.0 / 2.2));
    p = now < was ? p * (now / max(was, 1e-4)) : p + (now - was);
    gl_FragColor = vec4(pow(clamp(p, 0.0, 1.0), vec3(2.2)), c.a);
  }`;

export class Separation {
  constructor() {
    const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false,
      blending: THREE.NoBlending, uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])) });
    const views = { tFull: null, tBack: null, tFullDepth: null, tBackDepth: null };
    this.mask = pass(MASK_FRAG, { ...views, texel: new THREE.Vector2() });
    this.blur = pass(BLUR_FRAG, { tIn: null, dir: new THREE.Vector2() });
    this.combine = pass(COMBINE_FRAG, { ...views, tNear: null, tWide: null, px: new THREE.Vector2(), amt: 0, dim: 0 });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mask); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const sharp = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const soft = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.back = new THREE.WebGLRenderTarget(2, 2, { ...sharp, depthTexture: new THREE.DepthTexture(2, 2) });
    [this.near, this.wide, this.spare] = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(2, 2, soft));
    this.out = new THREE.WebGLRenderTarget(2, 2, { ...sharp, depthBuffer: false });
  }

  // full holds the finished scene. Returns a target of the same size with the model set apart.
  // dim always darkens the ground: right for looks that draw light on black, where dark means empty.
  render(renderer, scene, camera, model, full, { amt, dim = false }) {
    const w = full.width, h = full.height;
    // Same size and samples as the full picture, or edges would differ where nothing changed.
    if (this.back.samples !== full.samples) { this.back.dispose(); this.back.samples = full.samples; }
    this.back.setSize(w, h); this.out.setSize(w, h);
    const visible = model.visible;
    model.visible = false;
    renderer.setRenderTarget(this.back); renderer.render(scene, camera);
    model.visible = visible;

    for (const m of [this.mask, this.combine]) {
      const u = m.uniforms;
      u.tFull.value = full.texture; u.tFullDepth.value = full.depthTexture; u.tBack.value = this.back.texture; u.tBackDepth.value = this.back.depthTexture;
    }
    // The blur is always 120 rows, so it reaches equally far at every resolution.
    const nh = 120, nw = Math.max(1, Math.round(nh * w / h));
    for (const t of [this.near, this.wide, this.spare]) t.setSize(nw, nh);
    this.mask.uniforms.texel.value.set(1 / nw, 1 / nh);
    this.draw(renderer, this.mask, this.near);
    const blur = (from, to, step) => {
      const b = this.blur.uniforms;
      b.tIn.value = from.texture; b.dir.value.set(step / nw, 0); this.draw(renderer, this.blur, this.spare);
      b.tIn.value = this.spare.texture; b.dir.value.set(0, step / nh); this.draw(renderer, this.blur, to);
    };
    blur(this.near, this.near, 1);
    blur(this.near, this.wide, 3);

    const line = Math.max(1, Math.round(h / 300));      // one pixel of the retro picture, wider in a sharp one
    const c = this.combine.uniforms;
    c.tNear.value = this.near.texture; c.tWide.value = this.wide.texture; c.dim.value = dim ? 1 : 0; c.px.value.set(line / w, line / h); c.amt.value = amt;
    this.draw(renderer, this.combine, this.out);
    return this.out;
  }
  draw(renderer, material, target) {
    this.quad.material = material;
    renderer.setRenderTarget(target); renderer.render(this.scene, this.camera);
  }
}
