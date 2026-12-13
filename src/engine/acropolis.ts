import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { toX, toZ } from './geo.ts';

const MARBLE = 0xf2ead8;

/** A Doric/Ionic temple: stepped base, a peristyle of columns, entablature and pediments. */
function temple(o: { len: number; wid: number; colsX: number; colsZ: number; colH: number; colR: number; roof?: boolean; cella?: boolean; steps?: number }) {
  const parts: THREE.BufferGeometry[] = [];
  const steps = o.steps ?? 3;
  for (let s = 0; s < steps; s++) {
    const g = new THREE.BoxGeometry(o.len + (steps - s) * 1.4, 0.55, o.wid + (steps - s) * 1.4);
    parts.push(g.translate(0, 0.275 + s * 0.55, 0));
  }
  const base = steps * 0.55;
  const col = new THREE.CylinderGeometry(o.colR * 0.82, o.colR, o.colH, 12).translate(0, base + o.colH / 2, 0);
  const spot = (x: number, z: number) => parts.push(col.clone().translate(x, 0, z));
  const x0 = -o.len / 2 + o.colR * 1.4, z0 = -o.wid / 2 + o.colR * 1.4;
  const dx = (o.len - o.colR * 2.8) / (o.colsX - 1), dz = (o.wid - o.colR * 2.8) / (o.colsZ - 1);
  for (let i = 0; i < o.colsX; i++) { spot(x0 + i * dx, z0); spot(x0 + i * dx, -z0); }
  for (let j = 1; j < o.colsZ - 1; j++) { spot(x0, z0 + j * dz); spot(-x0, z0 + j * dz); }
  const top = base + o.colH;
  parts.push(new THREE.BoxGeometry(o.len - 0.4, 3.2, o.wid - 0.4).translate(0, top + 1.6, 0));
  if (o.cella) parts.push(new THREE.BoxGeometry(o.len * 0.68, o.colH * 0.92, o.wid * 0.62).translate(0, base + o.colH * 0.46, 0));
  // pediments at both ends: a triangular prism along the long axis
  const ph = o.wid * 0.14;
  const tri = new THREE.Shape([new THREE.Vector2(-o.wid / 2, 0), new THREE.Vector2(o.wid / 2, 0), new THREE.Vector2(0, ph)]);
  const ped = new THREE.ExtrudeGeometry(tri, { depth: o.roof ? o.len - 0.4 : 1.2, bevelEnabled: false });
  ped.rotateY(Math.PI / 2).translate(-(o.len - 0.4) / 2, top + 3.2, 0);
  parts.push(ped);
  if (!o.roof) parts.push(ped.clone().translate(o.len - 0.4 - 1.2, 0, 0));
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)).map((p) => { p.deleteAttribute('uv'); return p; }))!;
}

/** Hand-built Acropolis: Parthenon, Erechtheion, Propylaia, Athena Nike, sitting on the baked rock. */
export function buildAcropolis(heightAt: (x: number, z: number) => number) {
  const group = new THREE.Group();
  group.name = 'acropolis';
  const mat = new THREE.MeshLambertMaterial({ color: MARBLE });
  const place = (geo: THREE.BufferGeometry, lat: number, lon: number, bearing: number, name: string) => {
    const x = toX(lon), z = toZ(lat);
    // sit on the highest ground under the footprint so nothing floats or sinks into the rock
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    let y = -Infinity;
    for (const fx of [-0.5, 0, 0.5]) for (const fz of [-0.5, 0, 0.5]) y = Math.max(y, heightAt(x + fx * (bb.max.x - bb.min.x), z + fz * (bb.max.z - bb.min.z)));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y - 0.6, z);
    m.rotation.y = -(bearing - 90) * Math.PI / 180;
    m.castShadow = m.receiveShadow = true;
    m.name = name;
    m.userData.inspect = { kind: 'landmark', name };
    group.add(m);
  };
  // Parthenon: 69.5 × 30.9 m, 8 × 17 columns 10.4 m tall, axis ~ESE-WNW
  place(temple({ len: 69.5, wid: 30.9, colsX: 17, colsZ: 8, colH: 10.4, colR: 0.95, cella: true }), 37.97153, 23.72661, 77, 'Parthenon');
  // Erechtheion: smaller Ionic temple north of it
  place(temple({ len: 23.5, wid: 11.6, colsX: 6, colsZ: 3, colH: 6.6, colR: 0.4, roof: true, cella: true, steps: 1 }), 37.97206, 23.72620, 77, 'Erechtheion');
  // Propylaia: the gateway on the west side
  place(temple({ len: 24, wid: 18, colsX: 6, colsZ: 4, colH: 8.8, colR: 0.78, steps: 2 }), 37.97165, 23.72530, 167, 'Propylaia');
  // Temple of Athena Nike on its bastion
  place(temple({ len: 8.3, wid: 5.4, colsX: 4, colsZ: 2, colH: 4.1, colR: 0.27, roof: true, cella: true, steps: 1 }), 37.97150, 23.72497, 77, 'Temple of Athena Nike');
  return group;
}

/** The standing columns of the Temple of Olympian Zeus. */
export function buildOlympieion(heightAt: (x: number, z: number) => number) {
  const parts: THREE.BufferGeometry[] = [];
  const col = new THREE.CylinderGeometry(0.85, 1.0, 17.25, 12).translate(0, 17.25 / 2 + 1.2, 0);
  const cap = new THREE.BoxGeometry(2.4, 1.2, 2.4).translate(0, 17.25 + 1.8, 0);
  const one = mergeGeometries([col.toNonIndexed(), cap.toNonIndexed()].map((g) => { g.deleteAttribute('uv'); return g; }))!;
  // 13 at the south-east corner + 2 in the west; a 3-row cluster gives the right silhouette from afar
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) if (!(i > 2 && j === 0)) parts.push(one.clone().translate(i * 4.4, 0, j * 4.4));
  parts.push(one.clone().translate(-80, 0, 0));
  parts.push(one.clone().translate(-84.4, 0, 0));
  const base = new THREE.BoxGeometry(110, 1.2, 44).translate(-40, 0.6, 4.4).toNonIndexed();
  base.deleteAttribute('uv');
  parts.push(base);
  const g = mergeGeometries(parts)!;
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xe9dfca }));
  const x = toX(23.7333), z = toZ(37.9692);
  m.position.set(x, heightAt(x, z) - 0.3, z);
  m.rotation.y = -(77 - 90) * Math.PI / 180;
  m.castShadow = m.receiveShadow = true;
  m.name = 'Temple of Olympian Zeus';
  m.userData.inspect = { kind: 'landmark', name: m.name };
  return m;
}
