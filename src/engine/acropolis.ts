import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fetchJson } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { toX, toZ } from './geo.ts';

/*
 * The Acropolis, ported from ThreadAI's landing city: every monument from OSM building / building:part
 * footprints with their real heights, standing on a sandstone pedestal with weathered, chamfered cliffs
 * (the DEM alone rounds the rock into a hill), floodlit at night from the foot of the rock.
 */
const ROCK = '#CDBB98';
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

export async function buildAcropolis() {
  const data = await fetchJson<AcropolisData>('acropolis.json.gz');
  const group = new THREE.Group();
  group.name = 'acropolis';
  const rk = data.rock;
  if (!rk || !data.monuments.length) return { group, rockTop: 0, setNight(_lit: number) {} };

  // ---- the rock: a pedestal with weathered, chamfered cliffs
  const rockH = Y(rk.top) - Y(rk.base - 12), cliff = rockH * 0.55;
  const rockGeo = new THREE.ExtrudeGeometry(shapeFrom(rk.r), { depth: rockH - cliff, bevelEnabled: true, bevelThickness: cliff, bevelSize: 30, bevelSegments: 3, curveSegments: 1 });
  rockGeo.rotateX(-Math.PI / 2);
  rockGeo.translate(0, Y(rk.base - 12), 0);
  rockGeo.deleteAttribute('normal');
  rockGeo.deleteAttribute('uv');
  const rockMesh = mergeVertices(rockGeo, 0.5);
  {
    const p = rockMesh.attributes.position, top = Y(rk.top) - 0.5;
    const n = (x: number, z: number, s: number) => Math.sin(x * 0.091 + z * 0.057 + s) * Math.cos(z * 0.083 - x * 0.044 + s * 1.7);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y >= top) continue;
      const k = THREE.MathUtils.smoothstep(top - y, 0, 18);
      p.setXYZ(i, x + n(x, z, 1) * 9 * k, y + n(x, z, 5) * 5 * k, z + n(x, z, 9) * 9 * k);
    }
    rockMesh.computeVertexNormals();
  }
  const rockMat = new THREE.MeshStandardMaterial({ color: ROCK, roughness: 1, flatShading: true, side: THREE.DoubleSide, emissive: '#6b4a1e', emissiveIntensity: 0 });
  const rock = new THREE.Mesh(rockMesh, rockMat);
  rock.castShadow = rock.receiveShadow = true;
  rock.userData.inspect = { kind: 'landmark', name: 'Acropolis' };
  group.add(rock);

  // ---- the monuments, at their real OSM heights (min_height lifts the parts that start above ground)
  const mons = mergeGeometries(data.monuments.map((m) => prism(m.r, Y(m.g) + m.mh - (m.mh ? 0 : 0.6), Math.max(0.3, m.h - m.mh + (m.mh ? 0 : 0.6)))));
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
  const floods: THREE.SpotLight[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.5;
    const l = new THREE.SpotLight('#ffc98a', 0, 1100, 0.34, 1, 0);
    l.position.set(cx + Math.cos(a) * 480, Y(rk.base) - 30, cz + Math.sin(a) * 360);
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
      marbleMat.emissiveIntensity = 0.14 * lit;
      rockMat.emissiveIntensity = 0.05 * lit;
      for (const l of floods) l.intensity = 3.4 * lit;
      fill.intensity = 0.5 * lit;
    },
  };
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
