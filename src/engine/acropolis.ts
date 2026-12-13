import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fetchJson } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { toX, toZ } from './geo.ts';
import { shared } from './uniforms.ts';
import { buildRock } from './acrorock.ts';

/*
 * The Acropolis, ported from ThreadAI's landing city: every monument from OSM building / building:part
 * footprints with their real heights, standing on a sandstone pedestal with weathered, chamfered cliffs
 * (the DEM alone rounds the rock into a hill), floodlit at night from the foot of the rock.
 */
const MARBLE = '#F6F0E4';
const Y = (h: number) => h * RELIEF;

interface Monument { g: number; h: number; mh: number; r: number[]; name?: string }
interface AcropolisData { monuments: Monument[]; rock: { r: number[]; top: number; base: number } | null }

/** footprint ring in (x, z-south) → a Shape in (x, north) */
function shapeFrom(flat: number[]) {
  const s = new THREE.Shape();
  s.moveTo(flat[0], -flat[1]);
  for (let i = 2; i < flat.length; i += 2) s.lineTo(flat[i], -flat[i + 1]);
  return s;
}

function prism(flat: number[], bottom: number, height: number) {
  const g = new THREE.ExtrudeGeometry(shapeFrom(flat), { depth: height, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); // shape (x, north) → world (x, -z), extruded upwards
  g.translate(0, bottom, 0);
  g.deleteAttribute('uv');
  return g;
}

export async function buildAcropolis(heightAt: (x: number, z: number) => number) {
  const data = await fetchJson<AcropolisData>('acropolis.json.gz');
  const group = new THREE.Group();
  group.name = 'acropolis';
  const rk = data.rock;
  if (!rk || !data.monuments.length) return { group, rockTop: 0, setNight(_lit: number) {} };

  // ---- the rock itself is carved into the terrain by the bake (level plateau, cliffs, talus); here only
  // limestone outcrops break through the cliff face and the slopes, as on Lycabettus
  const rockMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, emissive: '#6b4a1e', emissiveIntensity: 0 });
  // only the fortification walls are a mesh; the rock itself is terrain (as on Lycabettus)
  const cliff = buildRock(rk.r, rk.top, heightAt);
  cliff.userData.inspect = { kind: 'landmark', name: 'Acropolis' };
  group.add(cliff);
  // limestone outcrops breaking through the steep band and the slope below, as on Lycabettus
  const rock = outcrops(rk.r, Y(rk.top), heightAt, rockMat);
  group.add(rock);

  // ---- the monuments, at their real OSM heights (min_height lifts the parts that start above ground)
  const onTop = data.monuments.filter((m) => Math.abs(m.g - rk.top) < 0.5 || m.h > 3); // low ruins on the slopes read as shards
  const mons = mergeGeometries(onTop.map((m) => prism(m.r, Y(m.g) + m.mh - (m.mh ? 0 : 0.6), Math.max(0.3, m.h - m.mh + (m.mh ? 0 : 0.6)))));
  const marbleMat = new THREE.MeshStandardMaterial({ color: MARBLE, roughness: 0.7, emissive: '#ffbf6a', emissiveIntensity: 0 });
  const monuments = new THREE.Mesh(mons, marbleMat);
  monuments.castShadow = monuments.receiveShadow = true;
  monuments.userData.inspect = { kind: 'landmark', name: 'Parthenon' };
  group.add(monuments);

  // ---- night: floodlights at the foot of the rock aimed up at the walls and the temple, so the marble is
  // shaded by real light (bright below, falling off above) rather than glowing on its own
  let cx = 0, cz = 0;
  const nPts = rk.r.length / 2;
  for (let i = 0; i < rk.r.length; i += 2) { cx += rk.r[i] / nPts; cz += rk.r[i + 1] / nPts; }
  const aim = new THREE.Vector3(cx, Y(rk.top) + 6, cz);
  shared.uAcro.value.set(cx, cz, Math.sqrt(Math.abs(polyArea(rk.r)) / Math.PI), Y(rk.top));
  const floods: THREE.SpotLight[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.5;
    const l = new THREE.SpotLight('#ffc98a', 0, 700, 0.26, 0.8, 1.6);
    l.position.set(cx + Math.cos(a) * 260, Y(rk.top) - 55, cz + Math.sin(a) * 200);
    l.target.position.copy(aim);
    group.add(l, l.target);
    floods.push(l);
  }
  const fill = new THREE.PointLight('#ffd9a6', 0, 420, 0); // soft fill across the plateau
  fill.position.set(cx, Y(rk.top) + 90, cz);
  group.add(fill);

  return {
    group,
    rockTop: Y(rk.top),
    setNight(lit: number) {
      marbleMat.emissiveIntensity = 0.22 * lit;
      rockMat.emissiveIntensity = 0.35 * lit;
      shared.uAcroGlow.value = lit;
      for (const l of floods) l.intensity = 2200 * lit;
      fill.intensity = 0;
    },
  };
}

function polyArea(r: number[]) { let a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return a / 2; }

/** Flat-shaded limestone boulders and slabs on the cliff band around the plateau. */
function outcrops(edge: number[], top: number, heightAt: (x: number, z: number) => number, mat: THREE.Material) {
  const pts: [number, number][] = [];
  for (let i = 0; i < edge.length; i += 2) pts.push([edge[i], edge[i + 1]]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length]; area += ax * bz - bx * az; }
  const sgn = area > 0 ? -1 : 1;
  const N = 900;
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), mat, N);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  let seed = 17, n = 0;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const per: number[] = [0];
  for (let i = 0; i < pts.length; i++) { const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length]; per.push(per[i] + Math.hypot(bx - ax, bz - az)); }
  const L = per[per.length - 1];
  for (let k = 0; k < N; k++) {
    const t = rnd() * L;
    let i = 0;
    while (per[i + 1] < t) i++;
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length], f = (t - per[i]) / (per[i + 1] - per[i] || 1);
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = (sgn * dz) / l, nz = (-sgn * dx) / l;
    const out = 4 + Math.pow(rnd(), 1.3) * 45; // most on the steep band, some further down
    const x = ax + dx * f + nx * out, z = az + dz * f + nz * out;
    const y = heightAt(x, z);
    if (top - y < 4) continue; // not on the rim
    const big = out < 14 ? 4 + rnd() * 6 : 1.5 + rnd() * 3.5;
    sc.set(big * (1 + rnd() * 0.8), big * (0.7 + rnd() * 0.9), big * (0.8 + rnd() * 0.6));
    q.setFromEuler(e.set(rnd() * 0.6, rnd() * 6.28, rnd() * 0.6));
    mesh.setMatrixAt(n, m4.compose(v.set(x, y + big * 0.2, z), q, sc));
    mesh.setColorAt(n, c.set(out < 14 ? '#C9B898' : '#BFB197').offsetHSL(0, 0, (rnd() - 0.5) * 0.12));
    n++;
  }
  mesh.count = n;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** The standing columns of the Temple of Olympian Zeus. */
export function buildOlympieion(heightAt: (x: number, z: number) => number) {
  const parts: THREE.BufferGeometry[] = [];
  const clean = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
  const col = new THREE.CylinderGeometry(0.85, 1.0, 17.25, 12).translate(0, 17.25 / 2 + 1.2, 0);
  const cap = new THREE.BoxGeometry(2.4, 1.2, 2.4).translate(0, 17.25 + 1.8, 0);
  const one = mergeGeometries([clean(col), clean(cap)])!;
  // 13 at the south-east corner + 2 in the west; a 3-row cluster gives the right silhouette from afar
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) if (!(i > 2 && j === 0)) parts.push(one.clone().translate(i * 4.4, 0, j * 4.4));
  parts.push(one.clone().translate(-80, 0, 0), one.clone().translate(-84.4, 0, 0));
  parts.push(clean(new THREE.BoxGeometry(110, 1.2, 44).translate(-40, 0.6, 4.4)));
  const m = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ color: MARBLE, roughness: 0.7 }));
  const x = toX(23.7333), z = toZ(37.9692);
  m.position.set(x, heightAt(x, z) - 0.3, z);
  m.rotation.y = -(77 - 90) * Math.PI / 180;
  m.castShadow = m.receiveShadow = true;
  m.name = 'Temple of Olympian Zeus';
  m.userData.inspect = { kind: 'landmark', name: m.name };
  return m;
}
