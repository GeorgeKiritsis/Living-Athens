import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fetchJson } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { shared } from './uniforms.ts';

/*
 * Hand-made models of landmarks that OSM only has as flat footprints, recreated from photographs:
 *  - Tzistarakis Mosque (Monastiraki): a cube under an octagonal drum and a tiled dome, an arcaded portico
 *  - Panagia Pantanassa (Monastiraki): a small basilica with a dome on a drum and a bell tower
 *  - St George's chapel on Lycabettus: whitewashed, with a little domed bell tower and a terrace
 *  - Lycabettus Theatre: an open-air cavea of stepped rings facing the stage
 *  - the big square fountains (Omonia, Syntagma): a lawn ring, a pool and jets of water
 * Each sits on its OSM footprint (centre, size and orientation from the bake).
 */
interface Mark { kind: string; x: number; z: number; len: number; wid: number; ang: number; g: number }

const clean = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
const paint = (g: THREE.BufferGeometry, hex: string) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const P = (g: THREE.BufferGeometry, hex: string) => paint(clean(g), hex);
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string) => P(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), hex);
const dome = (r: number, x: number, y: number, z: number, hex: string, squash = 1) =>
  P(new THREE.SphereGeometry(r, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, squash, 1).translate(x, y, z), hex);
const cyl = (rt: number, rb: number, h: number, x: number, y: number, z: number, hex: string, seg = 12) =>
  P(new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y + h / 2, z), hex);

/** A row of arches: piers with round heads cut as a solid arcade (front face along +z). */
function arcade(n: number, span: number, h: number, depth: number, hex: string) {
  const parts: THREE.BufferGeometry[] = [];
  const pier = span * 0.22, open = span - pier, total = n * span + pier;
  for (let i = 0; i <= n; i++) parts.push(box(pier, h, depth, -total / 2 + pier / 2 + i * span, 0, 0, hex));
  // spandrels over each arch: a slab with a half-disc cut approximated by a stepped lintel
  for (let i = 0; i < n; i++) {
    const cx = -total / 2 + pier + open / 2 + i * span;
    for (let k = 0; k < 4; k++) {
      const a = ((k + 0.5) / 4) * (Math.PI / 2), w = open / 2 - Math.cos(a) * (open / 2);
      const y = h + Math.sin(a) * (open / 2) * 0.9;
      parts.push(box(w, open / 8, depth, cx - open / 2 + w / 2, y - open / 16, 0, hex), box(w, open / 8, depth, cx + open / 2 - w / 2, y - open / 16, 0, hex));
    }
  }
  parts.push(box(total, open * 0.18, depth, 0, h + open * 0.45, 0, hex));
  return mergeGeometries(parts)!;
}

function mosque(m: Mark) {
  const L = Math.max(12, Math.min(m.len, 20)), W = Math.max(10, Math.min(m.wid, 16)), core = Math.min(L, W) * 0.95;
  const STONE = '#E7DCC4', TILE = '#B9714F';
  const parts = [
    box(core, 9.5, core, 0, 0, -1.5, STONE),
    // octagonal drum and the tiled dome
    cyl(core * 0.42, core * 0.46, 2.6, 0, 9.5, -1.5, STONE, 8),
    dome(core * 0.44, 0, 12.1, -1.5, TILE, 0.82),
    cyl(0.12, 0.12, 1.6, 0, 12.1 + core * 0.36, -1.5, '#6b5a3e', 6),
    // portico on the square side: arcade under a low roof with small domes
    arcade(3, 3.6, 3.8, 1.2, STONE).translate(0, 0, core / 2 + 1.2),
    box(core * 1.02, 0.5, 3.4, 0, 6.2, core / 2, '#D8CCB2'),
    ...[-1, 0, 1].map((i) => dome(1.25, i * 3.6, 6.7, core / 2, TILE, 0.7)),
    // stump of the minaret
    cyl(0.9, 1.0, 7, core / 2 - 0.5, 0, -core / 2 - 1.5, STONE, 8),
  ];
  return mergeGeometries(parts)!;
}

function pantanassa(m: Mark) {
  const L = Math.max(10, Math.min(m.len, 18)), W = Math.max(7, Math.min(m.wid, 12));
  const BRICK = '#D9B08A', ROOF = '#B5694A';
  const parts = [
    box(L, 6.5, W, 0, 0, 0, BRICK),
    // gabled roof along the nave
    P(new THREE.CylinderGeometry(W * 0.62, W * 0.62, L, 3, 1).rotateZ(Math.PI / 2).rotateX(Math.PI / 6).scale(1, 0.32, 0.82).translate(0, 6.5 + W * 0.1, 0), ROOF),
    // dome on a drum over the crossing
    cyl(2.1, 2.2, 3.2, L * 0.1, 7, 0, BRICK, 10),
    dome(2.25, L * 0.1, 10.2, 0, ROOF, 0.85),
    // bell tower at the west end
    box(3, 13, 3, -L / 2 + 1.5, 0, -W / 2 + 1.5, '#E6D3B6'),
    P(new THREE.ConeGeometry(2.2, 2.4, 4).rotateY(Math.PI / 4).translate(-L / 2 + 1.5, 14.2, -W / 2 + 1.5), ROOF),
  ];
  return mergeGeometries(parts)!;
}

function chapel() {
  const WHITE = '#F7F5EF';
  const parts = [
    // terrace around the chapel on the summit
    box(24, 0.8, 16, 0, -0.6, 0, '#E9E2D2'),
    box(11, 5, 6.5, 0, 0, 0, WHITE),
    P(new THREE.CylinderGeometry(3.25, 3.25, 11, 16, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2).scale(1, 0.55, 1).translate(0, 5, 0), WHITE),
    // bell tower with a small dome
    box(2.6, 8.5, 2.6, -6.6, 0, 1.6, WHITE),
    dome(1.45, -6.6, 8.5, 1.6, '#DCE4EE', 1),
    P(new THREE.BoxGeometry(0.15, 1.4, 0.15).translate(-6.6, 10.6, 1.6), '#4a4a4a'),
    // apse
    cyl(2.2, 2.2, 4, 5.4, 0, 0, WHITE, 14),
  ];
  return mergeGeometries(parts)!;
}

function theatre(m: Mark) {
  const R = Math.max(18, Math.min(Math.max(m.len, m.wid) * 0.55, 40));
  const parts: THREE.BufferGeometry[] = [];
  const rows = 10;
  for (let i = 0; i < rows; i++) {
    const r0 = R * 0.35 + (i * R * 0.65) / rows, r1 = r0 + (R * 0.65) / rows;
    const ring = new THREE.LatheGeometry([new THREE.Vector2(r0, 0), new THREE.Vector2(r1, 0), new THREE.Vector2(r1, 0.6), new THREE.Vector2(r0, 0.6)], 40, Math.PI * 0.05, Math.PI * 0.9);
    parts.push(P(ring.translate(0, i * 0.6, 0), i % 2 ? '#E6E1D6' : '#D9D3C6'));
  }
  parts.push(box(R * 0.9, 1.2, R * 0.3, 0, 0, -R * 0.18, '#7d7f86'));
  return mergeGeometries(parts)!;
}

function pool(m: Mark) {
  const R = Math.max(6, m.len);
  return mergeGeometries([
    P(new THREE.CylinderGeometry(R * 1.55, R * 1.55, 3, 48).translate(0, 0.45 - 1.5, 0), '#B2C470'),
    P(new THREE.LatheGeometry([[R, 0.3], [R, 0.95], [R - 0.5, 0.95], [R - 0.5, 0.5]].map(([r, y]) => new THREE.Vector2(r, y)), 48), '#E7E1D3'),
    P(new THREE.CircleGeometry(R - 0.5, 48).rotateX(-Math.PI / 2).translate(0, 0.75, 0), '#2F8A82'),
  ])!;
}

export async function loadLandmarks(heightAt: (x: number, z: number) => number) {
  const list = await fetchJson<Mark[]>('landmarks.json.gz');
  const group = new THREE.Group();
  group.name = 'landmarks';
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, emissive: '#ffbf6a', emissiveIntensity: 0 });
  const jets: { x: number; y: number; z: number; r: number }[] = [];
  for (const m of list) {
    const geo = m.kind === 'mosque' ? mosque(m) : m.kind === 'pantanassa' ? pantanassa(m) : m.kind === 'chapel' ? chapel()
      : m.kind === 'theatre' ? theatre(m) : m.kind === 'pool' ? pool(m) : null;
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, mat);
    // sit on the highest ground under the footprint, so a sloping square never swallows one side
    const reach = m.kind === 'pool' ? Math.max(6, m.len) * 1.55 : Math.max(m.len, m.wid) * 0.5;
    let y = heightAt(m.x, m.z);
    if (m.kind === 'pool') for (let a = 0; a < 12; a++) y = Math.max(y, heightAt(m.x + Math.cos(a * 0.524) * reach, m.z + Math.sin(a * 0.524) * reach));
    mesh.position.set(m.x, y - (m.kind === 'pool' ? 0.1 : 0.2), m.z);
    // footprint long axis → model x axis (world z is south, so the angle flips sign)
    mesh.rotation.y = -m.ang;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.inspect = { kind: 'landmark', name: { mosque: 'Tzistarakis Mosque', pantanassa: 'Panagia Pantanassa', chapel: "St George's Chapel, Lycabettus", theatre: 'Lycabettus Theatre', pool: 'Fountain' }[m.kind] };
    group.add(mesh);
    if (m.kind === 'pool') jets.push({ x: m.x, y: y + 0.6, z: m.z, r: Math.max(6, m.len) });
  }

  // Lycabettus' crest: grey limestone outcrops breaking through between the pines (flat-shaded, as in ThreadAI)
  const summit = list.find((m) => m.kind === 'chapel');
  if (summit) {
    const rockGeo = new THREE.IcosahedronGeometry(1, 0);
    const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: '#D3CCBD', roughness: 1, flatShading: true }), 260);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const top = heightAt(summit.x, summit.z);
    let n = 0, tries = 0, seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    while (n < 260 && tries++ < 4000) {
      const a = rnd() * Math.PI * 2, r = 12 + Math.pow(rnd(), 0.7) * 190;
      // the ridge runs NE–SW: stretch the scatter along it
      const x = summit.x + Math.cos(a) * r * 1.0 + Math.sin(a) * r * 0.0, z = summit.z + Math.sin(a) * r * 0.55;
      const y = heightAt(x, z);
      if (top - y > 70) continue; // only the upper slopes
      const s = (2.5 + rnd() * 7) * (1 - (top - y) / 90);
      sc.set(s * (1 + rnd()), s * (0.5 + rnd() * 0.6), s * (0.8 + rnd() * 0.6));
      q.setFromEuler(e.set(rnd() * 0.5, rnd() * 6.28, rnd() * 0.5));
      rocks.setMatrixAt(n++, m4.compose(v.set(x, y + s * 0.15, z), q, sc));
      rocks.setColorAt(n - 1, new THREE.Color('#D3CCBD').offsetHSL(0, 0, (rnd() - 0.5) * 0.12));
    }
    rocks.count = n;
    rocks.rotation.set(0, 0, 0);
    rocks.castShadow = rocks.receiveShadow = true;
    group.add(rocks);
  }

  // fountain jets: particles thrown up from rings of nozzles in each pool, falling back under gravity
  const N = 2400;
  const seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const spray = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#eaf4fb', size: 0.35, transparent: true, opacity: 0.85, depthWrite: false }));
  spray.frustumCulled = false;
  group.add(spray);

  return {
    group,
    tick(camDist: number, lamps: number) {
      mat.emissiveIntensity = lamps * 0.12;
      spray.visible = jets.length > 0 && camDist < 1400;
      if (!spray.visible) return;
      const t = shared.uTime.value, pos = geo.attributes.position.array as Float32Array;
      for (let i = 0; i < N; i++) {
        const j = jets[i % jets.length], s0 = seed[i * 4], s1 = seed[i * 4 + 1], s2 = seed[i * 4 + 2];
        const life = 1.6, k = ((t / life + s0) % 1) * life;
        // nozzles on a ring at 60% of the pool radius, plus a tall central jet
        const central = s2 < 0.3;
        const a = s1 * Math.PI * 2, rr = central ? 0 : j.r * 0.6;
        const v = central ? 11 : 6.5, out = central ? 0.4 : 1.1;
        pos[i * 3] = j.x + Math.cos(a) * (rr + out * k);
        pos[i * 3 + 1] = j.y + v * k - 4.9 * k * k;
        pos[i * 3 + 2] = j.z + Math.sin(a) * (rr + out * k);
        if (pos[i * 3 + 1] < j.y) pos[i * 3 + 1] = j.y;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}
