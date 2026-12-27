// Matériau du terrain : orthophoto, éclairage de Lambert par le soleil, ciel ambiant, brume d'altitude.
import * as THREE from 'three';

/**
 * Couleur de la mer sur les orthophotos IGN à petite échelle (sRGB). À grande échelle, l'IGN rend la mer
 * proche des côtes en blanc pur (la photo s'arrête au trait de côte) : le shader la repeint avec ce bleu.
 */
export const SEA_SRGB = [10, 59, 89];
const toLinear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };

/** Uniformes partagés par tous les carrés (le soleil, la brume, la caméra). */
export const sharedUniforms = {
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Vector3(2.4, 2.3, 2.15) },
  uAmb: { value: new THREE.Vector3(0.3, 0.38, 0.5) },
  uFogCol: { value: new THREE.Vector3(0.45, 0.55, 0.7) },
  uFogDen: { value: 1 / 70000 },
  uCam: { value: new THREE.Vector3() },
  uSea: { value: new THREE.Vector3(...SEA_SRGB.map(toLinear)) },
};

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
#ifdef WALLS
attribute vec3 color;
varying vec3 vCol;
#endif
#ifdef TREES
uniform sampler2D uOrtho;
attribute vec2 aUv;
varying vec3 vCol;
#endif
void main() {
  #if defined(WALLS)
  vCol = color;
  vUv = vec2(0.0);
  #elif defined(TREES)
  vUv = vec2(0.0);
  #ifdef TRUNK
  vCol = vec3(0.075, 0.05, 0.03);
  #else
  // Couleur de la photo sous la cime (moyenne de quelques pixels) ; hors des verts (ombre, toit,
  // route) ou trop claire ou trop sombre : vert moyen.
  vec3 c = textureLod(uOrtho, aUv, 2.0).rgb;
  float mx = max(c.r, max(c.g, c.b));
  if (mx > 0.2 || mx < 0.004 || c.g < c.r * 0.9 || c.g < c.b) c = vec3(0.07, 0.13, 0.04);
  vCol = c * 1.2;
  #endif
  #else
  vUv = uv;
  #endif
  #ifdef TREES
  mat4 mi = modelMatrix * instanceMatrix;
  vN = normalize(mat3(mi) * normal);
  vec4 w = mi * vec4(position, 1.0);
  #else
  vN = normal;
  vec4 w = modelMatrix * vec4(position, 1.0);
  #endif
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uOrtho;
uniform vec3 uSun, uSunCol, uAmb, uFogCol, uCam, uSea;
const float SEA_MAX_H = 3.0; // m : la mer vaut 0 (SRTM) ; neige et glaciers sont bien plus haut
uniform float uFogDen;
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
#if defined(WALLS) || defined(TREES)
varying vec3 vCol;
#endif
void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vN);
  #if defined(WALLS)
  vec3 t = pow(vCol, vec3(2.2)); // couleurs données en sRGB
  #elif defined(TREES)
  vec3 t = vCol;
  #else
  vec3 t = texture2D(uOrtho, vUv).rgb;
  #endif
  // Blanc pur au niveau de la mer : trou de l'orthophoto en mer près des côtes, repeint en bleu.
  if (vW.y < SEA_MAX_H && min(min(t.r, t.g), t.b) > 0.98) t = uSea;
  vec3 c = t * 0.95;
  float ndl = max(dot(n, uSun), 0.0);
  vec3 col = c * (uSunCol * ndl + uAmb * (0.55 + 0.45 * n.y));
  // Perspective aérienne : l'air est plus fin en altitude (échelle de hauteur 7 500 m).
  vec3 V = uCam - vW;
  float dist = length(V);
  float h1 = max(vW.y, 0.0), h2 = max(uCam.y, 0.0), Hs = 7500.0, dh = h2 - h1;
  float avg = abs(dh) > 1.0 ? Hs * (exp(-h1 / Hs) - exp(-h2 / Hs)) / dh : exp(-h1 / Hs);
  float f = 1.0 - exp(-dist * uFogDen * avg * 2.2);
  vec3 fc = uFogCol + uSunCol * 0.10 * pow(max(dot(-V / max(dist, 1.0), uSun), 0.0), 6.0);
  gl_FragColor = vec4(mix(col, fc, f), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

let grey = null;
/** Texture neutre en attendant l'orthophoto. */
function placeholder() {
  if (!grey) {
    grey = new THREE.DataTexture(new Uint8Array([118, 112, 104, 255]), 1, 1);
    grey.colorSpace = THREE.SRGBColorSpace;
    grey.needsUpdate = true;
  }
  return grey;
}

export function createTerrainMaterial(orthoTexture = null) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: { ...sharedUniforms, uOrtho: { value: orthoTexture ?? placeholder() } },
  });
}

let walls = null;
/** Matériau des murs des bâtiments : même lumière et même brume que le terrain, couleur par sommet (sRGB). */
export function wallMaterial() {
  walls ??= new THREE.ShaderMaterial({
    vertexShader, fragmentShader, defines: { WALLS: '' },
    uniforms: { ...sharedUniforms, uOrtho: { value: placeholder() } },
  });
  return walls;
}

/** Couronnes des arbres d'un carré : couleur prise dans la photo du carré (mêmes uniformes que le terrain). */
export function treeMaterial(terrain) {
  return new THREE.ShaderMaterial({ vertexShader, fragmentShader, defines: { TREES: '' }, uniforms: terrain.uniforms });
}

let trunks = null;
/** Troncs des arbres (couleur fixe), partagé. */
export function trunkMaterial() {
  trunks ??= new THREE.ShaderMaterial({
    vertexShader, fragmentShader, defines: { TREES: '', TRUNK: '' },
    uniforms: { ...sharedUniforms, uOrtho: { value: placeholder() } },
  });
  return trunks;
}

/** Texture WebGL à partir de l'ImageBitmap de l'orthophoto (ligne 0 au nord). */
export function orthoTexture(bitmap, anisotropy = 8) {
  const t = new THREE.Texture(bitmap);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}
