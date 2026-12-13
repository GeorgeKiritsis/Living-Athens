import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fetchJson } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { toX, toZ } from './geo.ts';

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

  // ---- the rock: the plateau ringed by its fortification walls, then limestone cliffs that fall away and
  // flare out into the real slopes, smoothly shaded (the DEM alone rounds the rock into a hill)
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, emissive: '#6b4a1e', emissiveIntensity: 0 });
  const rock = new THREE.Mesh(rockGeometry(rk.r, Y(rk.top), heightAt), rockMat);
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

/**
 * The rock as rings around the plateau edge: ring 0 is the top of the walls, ring 1 their foot, then the cliff
 * falls and flares outward until the last ring sits exactly on the terrain, so it blends into the slopes.
 */
function rockGeometry(edge: number[], top: number, heightAt: (x: number, z: number) => number) {
  // resample the edge every ~3 m and smooth it (Chaikin) so nothing reads as a polygon corner
  let ring: [number, number][] = [];
  for (let i = 0; i < edge.length; i += 2) ring.push([edge[i], edge[i + 1]]);
  for (let it = 0; it < 2; it++) {
    const out: [number, number][] = [];
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
      out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    ring = out;
  }
  const dense: [number, number][] = [];
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3));
    for (let k = 0; k < n; k++) dense.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  const N = dense.length;
  // outward normals (ring orientation decides the sign)
  let area = 0;
  for (let i = 0; i < N; i++) { const [ax, az] = dense[i], [bx, bz] = dense[(i + 1) % N]; area += ax * bz - bx * az; }
  const sgn = area > 0 ? -1 : 1;
  const nrm = dense.map((_, i) => {
    const [px, pz] = dense[(i - 1 + N) % N], [qx, qz] = dense[(i + 1) % N], dx = qx - px, dz = qz - pz, l = Math.hypot(dx, dz) || 1;
    return [(sgn * dz) / l, (-sgn * dx) / l];
  });
  const noise = (x: number, z: number, s: number) =>
    Math.sin(x * 0.071 + z * 0.043 + s) * Math.cos(z * 0.067 - x * 0.039 + s * 1.7) * 0.6 + Math.sin(x * 0.19 - z * 0.23 + s * 3.1) * 0.4;
  // offsets outward (m) and how far down each ring sits (0 = wall top, 1 = on the terrain)
  const OFF = [0, 0.6, 3, 7, 12, 18, 26, 36, 48];
  const WALL = 9 * RELIEF;
  const K = OFF.length;
  const pos = new Float32Array(N * K * 3), col = new Float32Array(N * K * 3);
  const wallC = new THREE.Color('#E2D6BC'), cliffC = new THREE.Color('#C2A97F'), darkC = new THREE.Color('#9A8160'), footC = new THREE.Color('#9DA67A');
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const [x0, z0] = dense[i], [nx, nz] = nrm[i];
    for (let k = 0; k < K; k++) {
      const wob = k >= 2 ? noise(x0, z0, 2) * 6 * Math.min(1, k / 4) : 0;
      const x = x0 + nx * (OFF[k] + wob), z = z0 + nz * (OFF[k] + wob);
      const ground = heightAt(x, z);
      let y: number;
      if (k === 0) y = top;
      else if (k === 1) y = top - WALL;
      else {
        // a steep cliff first, easing into the slope: ease-out curve from the wall foot down to the ground
        const t = (k - 1) / (K - 2), e = 1 - Math.pow(1 - t, 2.4);
        y = THREE.MathUtils.lerp(top - WALL, ground, e) + noise(x, z, 7) * 4 * (1 - t);
        y = Math.max(y, ground - 0.5);
      }
      if (k === K - 1) y = ground - 0.3;
      const o = (i * K + k) * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
      // stone walls on top, warm limestone banded by strata, greener at the foot
      if (k <= 1) c.copy(wallC);
      else {
        const t = (k - 1) / (K - 2), strata = 0.5 + 0.5 * Math.sin(y * 0.45 + noise(x, z, 4) * 2);
        c.copy(cliffC).lerp(darkC, strata * 0.45 * (1 - t)).lerp(footC, THREE.MathUtils.smoothstep(t, 0.55, 1));
      }
      col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < N; i++) for (let k = 0; k < K - 1; k++) {
    const a = i * K + k, b = ((i + 1) % N) * K + k;
    if (sgn > 0) idx.push(a, a + 1, b, b, a + 1, b + 1); else idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  // the plateau surface
  const capPts = dense.map(([x, z]) => new THREE.Vector2(x, -z));
  const tris = THREE.ShapeUtils.triangulateShape(capPts, []);
  const base = N * K;
  const pos2 = new Float32Array((base + N) * 3), col2 = new Float32Array((base + N) * 3);
  pos2.set(pos); col2.set(col);
  const topC = new THREE.Color('#DCD0B4');
  for (let i = 0; i < N; i++) {
    pos2.set([dense[i][0], top, dense[i][1]], (base + i) * 3);
    col2.set([topC.r, topC.g, topC.b], (base + i) * 3);
  }
  for (const [a, b, d] of tris) {
    const ccw = (capPts[b].x - capPts[a].x) * (capPts[d].y - capPts[a].y) - (capPts[b].y - capPts[a].y) * (capPts[d].x - capPts[a].x) > 0;
    if (ccw) idx.push(base + a, base + b, base + d); else idx.push(base + a, base + d, base + b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos2, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col2, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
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
