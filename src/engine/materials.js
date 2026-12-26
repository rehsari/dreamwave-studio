// Turns any imported material into a flat or toon one with the PS1 vertex and texture quirks.
import * as THREE from 'three';

export const snapUniforms = { uSnap: { value: 0 }, uSnapRes: { value: new THREE.Vector2(320, 240) }, uAffine: { value: 0 } };

const toonRamp = (() => {
  const d = new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]);
  const t = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();

export function addSnap(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnap = snapUniforms.uSnap; sh.uniforms.uSnapRes = snapUniforms.uSnapRes; sh.uniforms.uAffine = snapUniforms.uAffine;
    // vertex snapping (PS1 wobble) + affine UVs: pass uv*w and w so the GPU interpolates them linearly in screen space
    sh.vertexShader = 'uniform float uSnap; uniform vec2 uSnapRes; varying vec3 vAffine;\n' + sh.vertexShader.replace('#include <project_vertex>',
      `#include <project_vertex>
       if (uSnap > 0.5) { vec4 p = gl_Position; p.xy = floor(p.xy / p.w * uSnapRes + 0.5) / uSnapRes * p.w; gl_Position = p; }
       #ifdef USE_MAP
         vAffine = vec3(vMapUv * gl_Position.w, gl_Position.w);
       #else
         vAffine = vec3(0.0, 0.0, 1.0);
       #endif`);
    sh.fragmentShader = 'uniform float uAffine; varying vec3 vAffine;\n' + sh.fragmentShader.replace('#include <map_fragment>',
      `#ifdef USE_MAP
         vec4 sampledDiffuseColor = texture2D( map, mix( vMapUv, vAffine.xy / vAffine.z, uAffine ) );
         diffuseColor *= sampledDiffuseColor;
       #endif`);
  };
  mat.customProgramCacheKey = () => 'dreamwave-snap-affine';
  return mat;
}

// Resolves to nothing: stands in for a texture the model asked for but nobody supplied.
export const DEAD_URL = 'data:application/octet-stream;base64,';
// A texture is only handed an .image once its file has actually loaded, so this is what separates a
// real one from a reference that went nowhere. Only meaningful once the loaders have drained.
const liveTex = (t) => (t && t.image ? t : null);

export function convertMaterial(src, texSet) {
  // Keeping a texture that never loaded would both paint the mesh black and make the renderer
  // retry the upload every frame. Drop it and let the material fall back to its flat color.
  const map = liveTex(src.map), emis = liveTex(src.emissiveMap);
  const tex = map || emis || null;
  let color = map ? (src.color ? src.color.clone() : new THREE.Color(1, 1, 1))
    : emis ? new THREE.Color(1, 1, 1)
    : src.color ? src.color.clone() : new THREE.Color(0.8, 0.8, 0.8);
  // unlit-style exports keep their color in "emissive" with a black base color
  if (!tex && src.emissive && src.color && src.color.getHex() === 0 && src.emissive.getHex() !== 0) color = src.emissive.clone();
  if (tex) texSet.add(tex);
  const common = { map: tex, color, side: THREE.DoubleSide, transparent: !!src.transparent, alphaTest: src.alphaTest || 0,
                   opacity: src.opacity ?? 1, vertexColors: !!src.vertexColors };
  return { flat: addSnap(new THREE.MeshBasicMaterial(common)), toon: addSnap(new THREE.MeshToonMaterial({ ...common, gradientMap: toonRamp })) };
}
