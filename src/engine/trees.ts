import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fetchPack } from './pack.ts';

// broadleaf, pine, cypress, olive/scrub
const CROWN = [0x6f9a3e, 0x4f7f3a, 0x3e6b36, 0x8a9a5b];
const SHAPE = [[1, 1], [1.35, 0.55], [0.38, 1.8], [0.95, 0.75]]; // crown width, height multipliers

function treeGeometry(detail: number) {
  const crown = new THREE.IcosahedronGeometry(1, detail);
  crown.scale(0.34, 0.36, 0.34).translate(0, 0.62, 0);
  const trunk = new THREE.CylinderGeometry(0.03, 0.045, 0.4, 5, 1, true).translate(0, 0.2, 0);
  const tc = new Float32Array(trunk.attributes.position.count * 3).fill(0);
  for (let i = 0; i < tc.length; i += 3) { tc[i] = 0.35; tc[i + 1] = 0.27; tc[i + 2] = 0.2; }
  const cc = new Float32Array(crown.attributes.position.count * 3).fill(1);
  trunk.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  crown.setAttribute('color', new THREE.BufferAttribute(cc, 3));
  trunk.deleteAttribute('uv'); crown.deleteAttribute('uv');
  return mergeGeometries([crown.toNonIndexed(), trunk.toNonIndexed()])!;
}

/** All trees as instanced meshes, one per 1 km cell (the bake sorts them that way). */
export async function loadTrees() {
  const { arrays, meta } = await fetchPack('trees.bin.gz');
  const X = arrays.x as Int16Array, Z = arrays.z as Int16Array, Y = arrays.y as Int16Array, H = arrays.h as Uint8Array, T = arrays.t as Uint8Array;
  const q = meta.q as number, n = X.length;
  const geoNear = treeGeometry(1), geoFar = treeGeometry(0);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const group = new THREE.Group();
  group.name = 'trees';
  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const cellOf = (i: number) => Math.floor((Z[i] * q + 10240) / 1024) * 64 + Math.floor((X[i] * q + 10240) / 1024);
  let i = 0;
  while (i < n) {
    const c = cellOf(i);
    let j = i;
    while (j < n && cellOf(j) === c) j++;
    const lod = new THREE.LOD();
    const meshes = [geoNear, geoFar].map((g) => {
      const m = new THREE.InstancedMesh(g, mat, j - i);
      m.castShadow = g === geoNear;
      m.receiveShadow = false;
      return m;
    });
    for (let k = i; k < j; k++) {
      const h = H[k] / 10, t = T[k], sh = SHAPE[t] ?? SHAPE[0], r = ((k * 2654435761) >>> 0) / 4294967296;
      pos.set(X[k] * q, Y[k] / 10 - 0.3, Z[k] * q);
      quat.setFromAxisAngle(up, r * Math.PI * 2);
      scl.set(h * sh[0] * (0.85 + r * 0.3), h * sh[1], h * sh[0] * (0.85 + r * 0.3));
      m4.compose(pos, quat, scl);
      col.setHex(CROWN[t] ?? CROWN[0]).offsetHSL((r - 0.5) * 0.03, 0, (r - 0.5) * 0.08);
      for (const m of meshes) { m.setMatrixAt(k - i, m4); m.setColorAt(k - i, col); }
    }
    for (const m of meshes) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
    const cx = meshes[0].boundingSphere!.center.clone();
    lod.addLevel(meshes[0], 0);
    lod.addLevel(meshes[1], 1400);
    lod.addLevel(new THREE.Object3D(), 6500);
    // LOD measures from its own origin: put the origin at the cell centre and offset the instances back
    for (const m of meshes) m.position.set(-cx.x, 0, -cx.z);
    lod.position.set(cx.x, 0, cx.z);
    group.add(lod);
    i = j;
  }
  return { group, count: n };
}
