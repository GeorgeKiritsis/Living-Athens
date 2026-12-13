import * as THREE from 'three';
import { fetchPack } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { LOD_NEAR, LOD_FAR } from './buildings.ts';

// ThreadAI's low-poly canopies: flat-shaded icosahedra in a handful of greens
const LEAVES = ['#7FA06A', '#8DAE74', '#6F9460', '#9BB97F', '#86A86C'].map((c) => new THREE.Color(c));
const PINES = ['#5F8A56', '#6A9460', '#557F4E'].map((c) => new THREE.Color(c));
// broadleaf, pine, cypress, olive/scrub: canopy width and height multipliers
const SHAPE = [[1, 1.1], [1.25, 0.8], [0.45, 2.0], [0.85, 0.8]];
const hash = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** All trees as instanced canopies, one LOD per 1 km cell (the bake sorts them that way). */
export async function loadTrees() {
  const { arrays, meta } = await fetchPack('trees.bin.gz');
  const X = arrays.x as Int16Array, Z = arrays.z as Int16Array, Y = arrays.y as Int16Array, H = arrays.h as Uint8Array, T = arrays.t as Uint8Array;
  const q = meta.q as number, n = X.length;
  const canopyHi = new THREE.IcosahedronGeometry(1, 1), canopyLo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
  const group = new THREE.Group();
  group.name = 'trees';
  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  const cellOf = (i: number) => Math.floor((Z[i] * q + 10240) / 1024) * 64 + Math.floor((X[i] * q + 10240) / 1024);
  let i = 0;
  while (i < n) {
    const c = cellOf(i);
    let j = i;
    let cx = 0, cz = 0;
    while (j < n && cellOf(j) === c) { cx += X[j] * q; cz += Z[j] * q; j++; }
    cx /= j - i; cz /= j - i;
    const make = (geo: THREE.BufferGeometry, shadow: boolean) => {
      const m = new THREE.InstancedMesh(geo, mat, j - i);
      for (let k = i; k < j; k++) {
        const t = T[k], sh = SHAPE[t] ?? SHAPE[0], r = THREE.MathUtils.clamp((H[k] / 10) * 0.42, 2.5, 7.5);
        const ry = r * sh[1] * (1.1 + hash(k + 9) * 0.4);
        pos.set(X[k] * q - cx, (Y[k] / 10) * RELIEF + ry * 0.85, Z[k] * q - cz);
        quat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, hash(k) * 6.283);
        scl.set(r * sh[0], ry, r * sh[0]);
        m.setMatrixAt(k - i, m4.compose(pos, quat, scl));
        const pal = t === 1 || t === 2 ? PINES : LEAVES;
        m.setColorAt(k - i, pal[Math.floor(hash(k + 5) * pal.length)]);
      }
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      return m;
    };
    const lod = new THREE.LOD();
    lod.position.set(cx, 0, cz);
    lod.addLevel(make(canopyHi, true), 0);
    lod.addLevel(make(canopyLo, false), LOD_NEAR * 0.7);
    lod.addLevel(new THREE.Object3D(), LOD_FAR * 0.8);
    group.add(lod);
    i = j;
  }
  return { group, count: n };
}
