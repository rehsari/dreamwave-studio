// The classic V1 look: every effect in one full-screen shader. Kept exactly as it was, because the
// presets, saved looks and embedded viewers all depend on its output.
import * as THREE from 'three';

export function createClassicLook(rt) {
// ASCII glyph atlas: 10 characters from light to dense
const asciiTex = (() => {
  const ramp = ' .:-=+*#%@', c = document.createElement('canvas'); c.width = 320; c.height = 32;
  const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 320, 32);
  x.fillStyle = '#fff'; x.font = 'bold 30px ui-monospace, Menlo, Consolas, monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let i = 0; i < 10; i++) x.fillText(ramp[i], i * 32 + 16, 17);
  const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t;
})();
const palVecs = Array.from({ length: 32 }, () => new THREE.Vector3());

const material = new THREE.ShaderMaterial({
  uniforms: {
    tDiffuse: { value: rt.texture }, tDepth: { value: rt.depthTexture }, tAscii: { value: asciiTex },
    lowRes: { value: new THREE.Vector2() }, outRes: { value: new THREE.Vector2() },
    time: { value: 0 }, dpr: { value: 1 },
    chroma: { value: 0 }, bleed: { value: 0 }, grain: { value: 0 }, scan: { value: 0 }, jitter: { value: 0 },
    levels: { value: 64 }, dither: { value: 0 }, sat: { value: 1 }, contrast: { value: 1 }, vignette: { value: 0 },
    transparent: { value: 0 },
    pal: { value: palVecs }, palN: { value: 0 }, palMode: { value: 0 },
    styleMode: { value: 0 }, cellPx: { value: 8 }, outline: { value: 0 }, outlineColor: { value: new THREE.Vector3() }, paper: { value: new THREE.Vector3(0.95, 0.93, 0.88) },
    camNear: { value: 0.1 }, camFar: { value: 100 }, crt: { value: 0 }, glow: { value: 0 }, mask: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `
    precision highp float;
    uniform sampler2D tDiffuse; uniform sampler2D tDepth; uniform sampler2D tAscii;
    uniform vec2 lowRes; uniform vec2 outRes; uniform float time; uniform float dpr;
    uniform float chroma, bleed, grain, scan, jitter, levels, dither, sat, contrast, vignette, transparent;
    uniform vec3 pal[32]; uniform int palN; uniform float palMode;
    uniform float styleMode, cellPx, outline; uniform vec3 outlineColor; uniform vec3 paper;
    uniform float camNear, camFar, crt, glow, mask;
    varying vec2 vUv;
    const vec3 LUMA = vec3(0.299, 0.587, 0.114);
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    vec3 toSRGB(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }
    vec3 samp(vec2 uv){ return toSRGB(texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).rgb); }
    vec3 split(vec2 uv, float o){ return vec3(samp(uv + vec2(o, 0.0)).r, samp(uv).g, samp(uv - vec2(o, 0.0)).b); }
    const mat3 toYIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
    const mat3 fromYIQ = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
    float bayer2(vec2 a){ a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
    float bayer4(vec2 a){ return bayer2(0.5 * a) * 0.25 + bayer2(a); }
    vec3 grade(vec3 c){ float l = dot(c, LUMA); c = mix(vec3(l), c, sat); return (c - 0.5) * contrast + 0.5; }

    // toon outline: edges where depth jumps (planes have a flat 1/z, so only silhouettes and creases show)
    float invZ(vec2 uv){ float d = texture2D(tDepth, clamp(uv, 0.0, 1.0)).x * 2.0 - 1.0;
      return (camFar + camNear - d * (camFar - camNear)) / (2.0 * camNear * camFar); }
    float edgeAt(vec2 uv){
      if (outline <= 0.0) return 0.0;
      vec2 t = outline / lowRes;
      float c = invZ(uv), l = invZ(uv - vec2(t.x, 0.0)), r = invZ(uv + vec2(t.x, 0.0)), u = invZ(uv + vec2(0.0, t.y)), d = invZ(uv - vec2(0.0, t.y));
      float lap = abs(l + r + u + d - 4.0 * c);
      return smoothstep(0.03, 0.08, lap / max(max(max(l, r), max(u, d)), 1e-6));
    }
    vec3 nearestPal(vec3 c){
      float bd = 1e9; vec3 best = c;
      for (int i = 0; i < 32; i++) { if (i >= palN) break; vec3 d = c - pal[i]; float dd = dot(d, d); if (dd < bd) { bd = dd; best = pal[i]; } }
      return best;
    }
    vec3 quant(vec3 c, vec2 cellPos, float dith){
      float th = mix(0.5, bayer4(cellPos), dith);
      if (palMode > 1.5 && palN > 1) {                 // palette sorted dark -> light, pick by brightness
        float n = float(palN - 1);
        int idx = int(clamp(floor(clamp(dot(c, LUMA), 0.0, 1.0) * n + th), 0.0, n));
        return pal[idx];
      } else if (palMode > 0.5 && palN > 0) {
        return nearestPal(c + (th - 0.5) * dith * 0.35);
      } else if (levels < 63.5) {
        float n = levels - 1.0; return floor(clamp(c, 0.0, 1.0) * n + th) / n;
      }
      return c;
    }
    void main(){
      vec2 uv = vUv;
      if (crt > 0.0) { vec2 cc = uv * 2.0 - 1.0; cc *= 1.0 + dot(cc, cc) * crt * 0.14; uv = cc * 0.5 + 0.5; }
      float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
      vec2 uvw = uv;

      // tape tracking: per-line horizontal jitter + a slow rolling band
      float line = floor(uv.y * lowRes.y);
      float tf = floor(time * 24.0);
      float j = hash(vec2(line, tf)) - 0.5;
      float wave = sin(uv.y * 9.0 + time * 1.7) * sin(uv.y * 31.0 - time * 3.1);
      float bandY = fract(1.0 - time * 0.06);
      float band = exp(-pow((uv.y - bandY) * 30.0, 2.0));
      uv.x += jitter * (j * 0.9 / lowRes.x + wave * 0.0012 + band * (hash(vec2(line, tf + 7.0)) - 0.3) * 0.02);

      vec3 c; float alpha;
      vec2 fc = uvw * outRes;
      if (styleMode > 1.5) {
        // halftone: CMYK dots on rotated grids
        c = paper;
        for (int k = 0; k < 4; k++) {
          float a = k == 0 ? 0.2618 : k == 1 ? 1.309 : k == 2 ? 0.0 : 0.7854;
          mat2 Rm = mat2(cos(a), -sin(a), sin(a), cos(a));
          vec2 pp = Rm * fc;
          vec2 ctr = (floor(pp / cellPx) + 0.5) * cellPx;
          vec2 cuv = (transpose(Rm) * ctr) / outRes;
          vec3 sc = grade(samp(cuv));
          sc = mix(sc, outlineColor, edgeAt(cuv));
          sc = clamp(sc, 0.0, 1.0);
          float K = 1.0 - max(max(sc.r, sc.g), sc.b);
          vec3 cmy = (1.0 - sc - K) / max(1.0 - K, 1e-3);
          float v = k == 0 ? cmy.x : k == 1 ? cmy.y : k == 2 ? cmy.z : K;
          float rad = sqrt(clamp(v, 0.0, 1.0)) * cellPx * 0.62;
          float cov = 1.0 - smoothstep(rad - 0.8, rad + 0.8, length(pp - ctr));
          vec3 ink = k == 0 ? vec3(0.0, 0.68, 0.94) : k == 1 ? vec3(0.93, 0.05, 0.55) : k == 2 ? vec3(1.0, 0.93, 0.0) : vec3(0.07);
          c *= mix(vec3(1.0), ink, cov);
        }
        alpha = texture2D(tDiffuse, clamp(uvw, 0.0, 1.0)).a;
      } else if (styleMode > 0.5) {
        // ASCII: one character per cell, density from brightness
        vec2 id = floor(fc / cellPx), f = fract(fc / cellPx);
        vec2 cuv = (id + 0.5) * cellPx / outRes;
        vec3 sc = grade(samp(cuv));
        sc = mix(sc, outlineColor, edgeAt(cuv));
        float l = clamp(dot(sc, LUMA), 0.0, 0.999);
        float m = texture2D(tAscii, vec2((floor(l * 10.0) + f.x) / 10.0, f.y)).r;
        vec3 ink = palMode > 0.5 ? quant(sc, id, 0.0) : clamp(sc * 1.7 + 0.08, 0.0, 1.0);
        vec3 bgc = (palMode > 1.5 && palN > 0) ? pal[0] : vec3(0.0);
        c = mix(bgc, ink, m);
        alpha = texture2D(tDiffuse, clamp(cuv, 0.0, 1.0)).a;
      } else {
        float o = chroma * dpr / outRes.x;
        c = split(uv, o);
        alpha = max(max(texture2D(tDiffuse, clamp(uv + vec2(o, 0.0), 0.0, 1.0)).a, texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).a), texture2D(tDiffuse, clamp(uv - vec2(o, 0.0), 0.0, 1.0)).a);
        if (bleed > 0.0) {
          float bw = (1.0 + bleed * 2.5) / lowRes.x;
          vec2 iq = vec2(0.0);
          for (int k = -2; k <= 2; k++) iq += (toYIQ * split(uv + vec2(float(k) * bw, 0.0), o)).yz;
          iq /= 5.0;
          vec3 yiq = toYIQ * c;
          yiq.yz = mix(yiq.yz, iq, bleed);
          c = fromYIQ * yiq;
        }
        c = grade(c);
        c = mix(c, outlineColor, edgeAt(uv));
        c = quant(c, floor(uv * lowRes), dither);
      }
      if (glow > 0.0) {
        vec3 g = vec3(0.0);
        for (int k = 0; k < 8; k++) { float a = float(k) * 0.7854; g += max(samp(uv + vec2(cos(a), sin(a)) * 3.0 / lowRes) - 0.55, 0.0); }
        c += g / 8.0 * glow * 1.8;
      }
      float s = 0.5 + 0.5 * sin(gl_FragCoord.y * 3.14159 / (1.5 * dpr));
      c *= 1.0 - scan * 0.4 * (1.0 - s);
      vec2 gp = floor(gl_FragCoord.xy / max(dpr, 1.0));
      float g = hash(gp + fract(time * 7.13) * vec2(97.0, 13.0)) - 0.5;
      float gc = hash(gp.yx * 1.7 + fract(time * 3.7) * 31.0) - 0.5;
      c += grain * (vec3(g) * 0.16 + vec3(gc, -gc, gc * 0.5) * 0.05);
      c += band * jitter * 0.04;
      if (mask > 0.0) {
        float m3 = mod(floor(gl_FragCoord.x / max(dpr, 1.0)), 3.0);
        vec3 msk = m3 < 1.0 ? vec3(1.0, 0.65, 0.65) : m3 < 2.0 ? vec3(0.65, 1.0, 0.65) : vec3(0.65, 0.65, 1.0);
        c *= mix(vec3(1.0), msk, mask) * (1.0 + mask * 0.2);
      }
      vec2 q = vUv - 0.5;
      c *= 1.0 - vignette * dot(q, q) * 1.8;
      if (crt > 0.0) { vec2 e = abs(uvw * 2.0 - 1.0); c *= inside * (1.0 - smoothstep(0.97, 1.0, max(e.x, e.y))); }
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), mix(1.0, clamp(alpha, 0.0, 1.0) * inside, transparent));
    }`,
  depthTest: false, depthWrite: false,
});
return { material, palVecs };
}
