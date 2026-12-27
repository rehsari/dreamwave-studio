// What a sprite artist works out before drawing: the round form behind a model's few faces, and the
// handful of colors it is really made of. Both are read once from the model itself, not from a
// rendered picture, so they never change with the pose, the camera or the window.
import * as THREE from 'three';
import { toLinear } from './sprite-colors.js';

// Adds a `soft` attribute: every corner that shares a place shares one direction. Low-poly models often
// split their corners, which makes light fall face by face. Edges sharper than about 100 degrees stay.
export function softNormals(geo) {
  const pos = geo.attributes.position; if (!pos || geo.attributes.soft) return;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nor = geo.attributes.normal, n = pos.count, out = new Float32Array(n * 3), places = new Map(), of = new Int32Array(n);
  geo.computeBoundingBox();
  const step = Math.max(geo.boundingBox.getSize(new THREE.Vector3()).length() * 1e-4, 1e-9);
  const groups = [];
  for (let i = 0; i < n; i++) {
    const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map(v => Math.round(v / step)).join();
    let g = places.get(key); if (g === undefined) { places.set(key, g = groups.length); groups.push([]); }
    of[i] = g; groups[g].push(i);
  }
  for (let i = 0; i < n; i++) {
    const x = nor.getX(i), y = nor.getY(i), z = nor.getZ(i); let sx = 0, sy = 0, sz = 0, seen = 0;
    for (const j of groups[of[i]]) {
      const a = nor.getX(j), b = nor.getY(j), c = nor.getZ(j);
      if (a * x + b * y + c * z > -0.2) { sx += a; sy += b; sz += c; }
      if (++seen > 64) break;           // the tip of a dense cone: enough to know which way it points
    }
    const l = Math.hypot(sx, sy, sz); out.set(l > 1e-6 ? [sx / l, sy / l, sz / l] : [x, y, z], i * 3);
  }
  geo.setAttribute('soft', new THREE.BufferAttribute(out, 3));
}

function pixelsOf(tex, cache) {
  const img = tex.image; if (cache.has(img)) return cache.get(img);
  let out = null;
  try {
    if (img.data && img.data.length === img.width * img.height * 4 && img.data.BYTES_PER_ELEMENT === 1) out = { w: img.width, h: img.height, d: img.data };
    else {
      const w = Math.min(512, img.width), h = Math.min(512, img.height), c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0, w, h);
      out = { w, h, d: x.getImageData(0, 0, w, h).data };
    }
  } catch { /* a format the page can't read back: the plain color stands in */ }
  cache.set(img, out); return out;
}

// Looks at evenly spread points on the model's surface and notes the color painted there.
export function surfaceColors(meshes, count = 6000) {
  const tris = [], cache = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(); let total = 0;
  for (const mesh of meshes) {
    const geo = mesh.geometry, pos = geo.attributes.position, idx = geo.index; if (!pos) continue;
    const scale = mesh.getWorldScale(new THREE.Vector3()), n = Math.floor((idx ? idx.count : pos.count) / 3), at = (k) => idx ? idx.getX(k) : k;
    const mats = [mesh.userData.flat].flat(), skip = Math.max(1, Math.ceil(n / 60000));       // a dense scan needs no more than this
    for (let t = 0; t < n; t += skip) {
      const v = [at(t * 3), at(t * 3 + 1), at(t * 3 + 2)];
      a.fromBufferAttribute(pos, v[0]).multiply(scale); b.fromBufferAttribute(pos, v[1]).multiply(scale).sub(a); c.fromBufferAttribute(pos, v[2]).multiply(scale).sub(a);
      const area = b.cross(c).length() * skip; if (!(area > 0)) continue;
      const g = mats.length > 1 ? geo.groups.find(g => t * 3 >= g.start && t * 3 < g.start + g.count) : null;
      total += area; tris.push({ end: total, v, geo, mat: mats[g ? g.materialIndex : 0] || mats[0] });
    }
  }
  const out = [], uv = new THREE.Vector2(), srgb = new THREE.Color(); let i = 0, seed = 1;
  const next = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  for (let k = 0; k < count && tris.length; k++) {
    const want = (k + 0.5) / count * total; while (i < tris.length - 1 && tris[i].end < want) i++;
    const { v, geo, mat } = tris[i]; let p = next(), q = next(); if (p + q > 1) { p = 1 - p; q = 1 - q; }
    const w = [1 - p - q, p, q], mix = (attr, f) => w[0] * attr[f](v[0]) + w[1] * attr[f](v[1]) + w[2] * attr[f](v[2]);
    let r = mat.color.r, g = mat.color.g, bl = mat.color.b;
    if (mat.vertexColors && geo.attributes.color) { r *= mix(geo.attributes.color, 'getX'); g *= mix(geo.attributes.color, 'getY'); bl *= mix(geo.attributes.color, 'getZ'); }
    const set = mat.map && geo.attributes[mat.map.channel ? 'uv' + mat.map.channel : 'uv'], px = set && pixelsOf(mat.map, cache);
    if (px) {
      uv.set(mix(set, 'getX'), mix(set, 'getY')); mat.map.updateMatrix(); mat.map.transformUv(uv);   // also wraps, and flips where the format does
      const o = (Math.min(px.h - 1, Math.max(0, Math.floor(uv.y * px.h))) * px.w + Math.min(px.w - 1, Math.max(0, Math.floor(uv.x * px.w)))) * 4;
      if (px.d[o + 3] < 90) continue;       // a hole cut by the texture
      const t = [px.d[o], px.d[o + 1], px.d[o + 2]].map(x => toLinear(x / 255)); r *= t[0]; g *= t[1]; bl *= t[2];
    }
    srgb.setRGB(r, g, bl).convertLinearToSRGB();
    out.push([srgb.r, srgb.g, srgb.b].map(x => Math.round(Math.min(1, Math.max(0, x)) * 255)));
  }
  return out;
}
