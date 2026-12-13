import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fetchPack } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { shared } from './uniforms.ts';

/*
 * Street furniture from OSM in the centre: lamps, benches, flagpoles with the Greek flag, fountains, kiosks,
 * artworks / memorials and metro entrances. One InstancedMesh per kind, hidden beyond a short range.
 */
const RANGE = 1600;
const clean = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
const tint = (g: THREE.BufferGeometry, hex: string) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const part = (g: THREE.BufferGeometry, hex: string) => tint(clean(g), hex);

function lampGeo() {
  return mergeGeometries([
    part(new THREE.CylinderGeometry(0.09, 0.13, 6, 6).translate(0, 3, 0), '#3b4148'),
    part(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 5).rotateZ(Math.PI / 2).translate(0.5, 5.9, 0), '#3b4148'),
  ])!;
}
function lampHeadGeo() { return part(new THREE.SphereGeometry(0.32, 8, 6).translate(1.05, 5.75, 0), '#fff3d6'); }
function benchGeo() {
  return mergeGeometries([
    part(new THREE.BoxGeometry(1.8, 0.08, 0.45).translate(0, 0.45, 0), '#8a6a4a'),
    part(new THREE.BoxGeometry(1.8, 0.4, 0.06).translate(0, 0.7, -0.2), '#8a6a4a'),
    part(new THREE.BoxGeometry(0.08, 0.45, 0.45).translate(-0.8, 0.22, 0), '#4a4d52'),
    part(new THREE.BoxGeometry(0.08, 0.45, 0.45).translate(0.8, 0.22, 0), '#4a4d52'),
  ])!;
}
function poleGeo() { return part(new THREE.CylinderGeometry(0.06, 0.09, 12, 6).translate(0, 6, 0), '#e8ecef'); }
function kioskGeo() {
  return mergeGeometries([
    part(new THREE.BoxGeometry(2.2, 2.4, 1.8).translate(0, 1.2, 0), '#2f6b4f'),
    part(new THREE.BoxGeometry(2.9, 0.15, 2.5).translate(0, 2.55, 0), '#e9e3d3'),
    part(new THREE.BoxGeometry(2.3, 0.5, 1.9).translate(0, 2.25, 0), '#f2c14e'),
  ])!;
}
function artGeo() {
  return mergeGeometries([
    part(new THREE.BoxGeometry(1.6, 1.4, 1.6).translate(0, 0.7, 0), '#d8d2c4'),
    part(new THREE.CylinderGeometry(0.35, 0.45, 1.9, 8).translate(0, 2.35, 0), '#8f8a80'),
    part(new THREE.SphereGeometry(0.33, 8, 6).translate(0, 3.5, 0), '#8f8a80'),
  ])!;
}
function metroGeo() {
  return mergeGeometries([
    part(new THREE.BoxGeometry(3.4, 0.9, 6).translate(0, 0.45, 0), '#c9ced3'),
    part(new THREE.BoxGeometry(3.8, 0.12, 6.4).translate(0, 2.4, 0), '#e4e7ea'),
    part(new THREE.CylinderGeometry(0.07, 0.07, 2.4, 5).translate(-1.7, 1.2, 2.9), '#5d646b'),
    part(new THREE.CylinderGeometry(0.07, 0.07, 2.4, 5).translate(1.7, 1.2, 2.9), '#5d646b'),
    part(new THREE.BoxGeometry(0.8, 0.8, 0.12).translate(0, 3.1, 3.0), '#1f5aa6'),
  ])!;
}
function fountainGeo() {
  const rim = new THREE.LatheGeometry([[1, 0], [1, 0.55], [0.9, 0.55], [0.9, 0.2]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
  return mergeGeometries([
    part(rim, '#e4ddcd'),
    part(new THREE.CircleGeometry(0.9, 28).rotateX(-Math.PI / 2).translate(0, 0.42, 0), '#6fa6c8'),
    part(new THREE.CylinderGeometry(0.06, 0.1, 0.9, 6).translate(0, 0.8, 0), '#e4ddcd'),
  ])!;
}

/** The Greek flag: nine stripes and a cross, drawn once. */
export function flagTexture() {
  const c = document.createElement('canvas');
  c.width = 108; c.height = 72;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 9; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#0d5eaf'; g.fillRect(0, i * 8, 108, 8); }
  g.fillStyle = '#0d5eaf'; g.fillRect(0, 0, 40, 40);
  g.fillStyle = '#ffffff'; g.fillRect(16, 0, 8, 40); g.fillRect(0, 16, 40, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function loadProps() {
  const { arrays, meta } = await fetchPack('props.bin.gz');
  const K = arrays.k as Uint8Array, X = arrays.x as Int16Array, Z = arrays.z as Int16Array, Y = arrays.y as Int16Array, D = arrays.d as Uint8Array;
  const q = meta.q as number, n = K.length;
  const group = new THREE.Group();
  group.name = 'props';
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  const glowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, emissive: '#ffd59a', emissiveIntensity: 0 });
  const flagMat = new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.8 });
  flagMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float k = uv.x; // 0 at the pole
        transformed.z += sin(uTime * 3.2 + k * 5.0 + iw.x * 0.1) * 0.25 * k;
        transformed.y += sin(uTime * 2.1 + k * 3.0) * 0.06 * k;`);
  };
  const flagGeo = new THREE.PlaneGeometry(2.4, 1.6, 12, 1).translate(1.2, 11.1, 0);
  const kinds: { geo: THREE.BufferGeometry; mat: THREE.Material; k: number; scale?: (i: number) => number }[] = [
    { geo: lampGeo(), mat, k: 0 }, { geo: lampHeadGeo(), mat: glowMat, k: 0 }, { geo: benchGeo(), mat, k: 1 },
    { geo: poleGeo(), mat, k: 2 }, { geo: flagGeo, mat: flagMat, k: 2 },
    { geo: fountainGeo(), mat, k: 3, scale: (i) => Math.max(1.8, Math.min(14, D[i] / 4 || 2.5)) },
    { geo: kioskGeo(), mat, k: 4 }, { geo: artGeo(), mat, k: 5 }, { geo: metroGeo(), mat, k: 6 },
  ];
  const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), qt = new THREE.Quaternion(), s = new THREE.Vector3();
  const meshes: THREE.InstancedMesh[] = [];
  for (const kd of kinds) {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (K[i] === kd.k && !(kd.k === 3 && D[i] / 4 > 6)) idx.push(i); // big pools are hand-made
    if (!idx.length) continue;
    const mesh = new THREE.InstancedMesh(kd.geo, kd.mat, idx.length);
    idx.forEach((i, j) => {
      const h = ((i * 2654435761) >>> 0) / 4294967296;
      p.set(X[i] * q, (Y[i] / 10) * RELIEF - 0.05, Z[i] * q);
      qt.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, kd.k === 3 ? 0 : (kd.k === 2 ? 0.4 : h * Math.PI * 2));
      s.setScalar(kd.scale ? kd.scale(i) : 1);
      mesh.setMatrixAt(j, m4.compose(p, qt, s));
    });
    mesh.castShadow = kd.k !== 0 || kd.mat !== glowMat;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
  }
  return {
    group,
    count: n,
    tick(cam: THREE.Camera, target: THREE.Vector3, lamps: number) {
      // small things only near the camera's focus
      group.visible = group.userData.enabled !== false && cam.position.distanceTo(target) < RANGE;
      glowMat.emissiveIntensity = lamps * 2.2;
    },
  };
}

/** A single big Greek flag on a tall pole, waving (the one on the Acropolis belvedere). */
export function greekFlag(poleH = 18, w = 7.2) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, poleH, 8).translate(0, poleH / 2, 0), new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.5 }));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8).translate(0, poleH + 0.2, 0), new THREE.MeshStandardMaterial({ color: '#d8b45a', roughness: 0.4, metalness: 0.4 }));
  const mat = new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.85, emissive: '#ffffff', emissiveIntensity: 0 });
  mat.emissiveMap = mat.map;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float k = uv.x; // 0 at the pole
        transformed.z += (sin(uTime * 2.6 - k * 6.0) * 0.55 + sin(uTime * 4.1 - k * 11.0) * 0.18) * k;
        transformed.y += sin(uTime * 1.7 - k * 4.0) * 0.15 * k - 0.25 * k * k;`);
  };
  const h = w * 2 / 3;
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 24, 6).translate(w / 2 + 0.15, poleH - h / 2 - 0.2, 0), mat);
  pole.castShadow = flag.castShadow = true;
  g.add(pole, knob, flag);
  g.name = 'acropolis-flag';
  g.userData.setNight = (lit: number) => { mat.emissiveIntensity = 0.45 * lit; };
  return g;
}
