import * as THREE from 'three';
import { fetchPack } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { toX, toZ } from './geo.ts';

/*
 * Buildings, styled and tiled the way ThreadAI's landing city does it: white walls, roofs carrying the colour
 * (Plaka's terracotta and ochre around the rock, cooling into pale blues further out), one mesh per 350 m tile
 * so the GPU culls by frustum, and levels of detail like a game: every building near the camera, merged blocks
 * further out, nothing inside the far fog.
 */
const WALL = new THREE.Color('#F6F8FA');
const YARD = new THREE.Color('#D9DEE3');
const ROOFS_NEAR = ['#E3A27E', '#E9B98F', '#EED3A2', '#F1E2C6', '#DD9473', '#F3EADB'].map((c) => new THREE.Color(c));
const ROOFS_FAR = ['#D5E3F1', '#E3EBF4', '#EEF2F7', '#C9DBEE', '#EDE3C4', '#F4F6F9'].map((c) => new THREE.Color(c));
const CHURCH = new THREE.Color('#C98A5E');
export const LOD_NEAR = 2300; // beyond this a tile shows merged blocks instead of buildings
export const LOD_FAR = 9000; // beyond this a tile is not drawn
const PARTHENON = { x: toX(23.72661), z: toZ(37.97153) };

const hash = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

interface Lot { ring: Float32Array; base: number; h: number; kind: number; seed: number }

export async function loadBuildings() {
  const { arrays, meta } = await fetchPack('buildings.bin.gz');
  const cnt = arrays.cnt as Uint16Array, hh = arrays.h as Uint16Array, base = arrays.base as Int16Array;
  const kind = arrays.kind as Uint8Array, seed = arrays.seed as Uint8Array, d = arrays.xz as Int16Array;
  const tileArr = arrays.tile as Uint16Array, lod = arrays.lod as Uint8Array;
  const q = meta.q as number;

  // decode delta-coded rings into per-tile lists for each level of detail
  const tiles = new Map<number, { hi: Lot[]; lo: Lot[] }>();
  let k = 0;
  for (let b = 0; b < cnt.length; b++) {
    const ring = new Float32Array(cnt[b] * 2);
    let x = 0, z = 0;
    for (let i = 0; i < cnt[b]; i++, k++) {
      x = i === 0 ? d[k * 2] : x + d[k * 2];
      z = i === 0 ? d[k * 2 + 1] : z + d[k * 2 + 1];
      ring[i * 2] = x * q; ring[i * 2 + 1] = z * q;
    }
    const t = tiles.get(tileArr[b]) ?? { hi: [], lo: [] };
    tiles.set(tileArr[b], t);
    const lot: Lot = { ring, base: (base[b] / 10) * RELIEF, h: hh[b] / 10, kind: kind[b], seed: seed[b] + b * 256 };
    if (lod[b] !== 1) t.hi.push(lot);
    if (lod[b] !== 0) t.lo.push(lot);
  }

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const windowMat = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  windowMat.visible = false;
  const group = new THREE.Group();
  group.name = 'buildings';
  let verts = 0, count = 0;
  for (const t of tiles.values()) {
    const lodObj = new THREE.LOD();
    const hi = new THREE.Mesh(plotsGeometry(t.hi), mat);
    hi.castShadow = hi.receiveShadow = true;
    hi.add(new THREE.Points(windowsGeometry(t.hi, 1), windowMat));
    const lo = new THREE.Mesh(plotsGeometry(t.lo), mat);
    lo.receiveShadow = true;
    lo.add(new THREE.Points(windowsGeometry(t.lo, 0.35), windowMat));
    lodObj.addLevel(hi, 0);
    lodObj.addLevel(lo, LOD_NEAR);
    lodObj.addLevel(new THREE.Object3D(), LOD_FAR);
    // LOD distances are measured to the object's position: put it at the tile's centre
    const c = (t.hi.length ? hi : lo).geometry.boundingSphere!.center.clone();
    lodObj.position.copy(c);
    hi.position.copy(c).negate();
    lo.position.copy(c).negate();
    group.add(lodObj);
    verts += hi.geometry.attributes.position.count;
    count += t.hi.length;
  }
  return {
    group, count, verts,
    /** night: windows fade in (bloom does the glow); from far away they shrink so the city doesn't blow out */
    setNight(lit: number, camDist: number) {
      windowMat.visible = lit > 0.01;
      windowMat.opacity = lit * THREE.MathUtils.clamp(1.25 - camDist / 6000, 0.45, 1);
      windowMat.size = THREE.MathUtils.clamp(3.2 - camDist / 1600, 1.1, 3);
    },
  };
}

function roofFor(l: Lot, cx: number, cz: number) {
  if (l.h < 4) return YARD;
  if (l.kind === 2) return CHURCH;
  const warm = 1 - THREE.MathUtils.smoothstep(Math.hypot(cx - PARTHENON.x, cz - PARTHENON.z), 450, 1300);
  const pal = hash(l.seed) < warm ? ROOFS_NEAR : ROOFS_FAR;
  return pal[Math.floor(hash(l.seed + 7) * pal.length)];
}

/** All lots of a tile in one pass: walls as quads, roofs triangulated, colours per vertex (ThreadAI's plotsGeometry). */
function plotsGeometry(lots: Lot[]) {
  const rings = lots.map((l) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < l.ring.length; i += 2) pts.push(new THREE.Vector2(l.ring[i], -l.ring[i + 1])); // (x, north)
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const caps = pts.length >= 3 ? THREE.ShapeUtils.triangulateShape(pts, []) : [];
    return { pts, caps };
  });
  let tris = 0;
  for (const r of rings) if (r.caps.length) tris += r.pts.length * 2 + r.caps.length;
  const pos = new Float32Array(tris * 9), nor = new Float32Array(tris * 9), col = new Float32Array(tris * 9);
  let o = 0;
  const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color) => {
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
    nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
    col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b;
    o += 3;
  };
  lots.forEach((l, k) => {
    const { pts, caps } = rings[k];
    if (!caps.length) return;
    const y0 = l.base - 3, y1 = l.base + l.h;
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    const roof = roofFor(l, cx / pts.length, -cy / pts.length);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, nx = dy / len, nz = dx / len;
      // world: X = x, Z = -y; counter-clockwise rings give outward-facing quads
      put(p.x, y0, -p.y, nx, 0, nz, WALL); put(q.x, y0, -q.y, nx, 0, nz, WALL); put(q.x, y1, -q.y, nx, 0, nz, WALL);
      put(p.x, y0, -p.y, nx, 0, nz, WALL); put(q.x, y1, -q.y, nx, 0, nz, WALL); put(p.x, y1, -p.y, nx, 0, nz, WALL);
    }
    for (const [a, c, dd] of caps) {
      // a counter-clockwise triangle in (x, y) faces +Y once mapped to (x, -y)
      const ccw = (pts[c].x - pts[a].x) * (pts[dd].y - pts[a].y) - (pts[c].y - pts[a].y) * (pts[dd].x - pts[a].x) > 0;
      const [m, n] = ccw ? [c, dd] : [dd, c];
      put(pts[a].x, y1, -pts[a].y, 0, 1, 0, roof); put(pts[m].x, y1, -pts[m].y, 0, 1, 0, roof); put(pts[n].x, y1, -pts[n].y, 0, 1, 0, roof);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

/** Lit windows for the night: a few warm (and some cool) points on the walls of every building, seeded (ThreadAI). */
function windowsGeometry(lots: Lot[], dens: number) {
  const pos: number[] = [], col: number[] = [];
  const warm = [new THREE.Color('#ffd28a'), new THREE.Color('#ffe2a8'), new THREE.Color('#ffc46b'), new THREE.Color('#cfe2ff')];
  lots.forEach((l) => {
    if (l.h < 6) return;
    const k = l.seed, n = l.ring.length / 2;
    const lit = Math.min(12, Math.round((l.h / 3.3) * (0.7 + hash(k * 3.1) * 1.1) * dens));
    for (let w = 0; w < lit; w++) {
      const e = Math.floor(hash(k * 7 + w) * n), j = (e + 1) % n;
      const t = 0.15 + hash(k * 11 + w) * 0.7;
      const ax = l.ring[e * 2], az = l.ring[e * 2 + 1], bx = l.ring[j * 2], bz = l.ring[j * 2 + 1];
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
      const floor = 1 + Math.floor(hash(k * 13 + w) * Math.max(1, l.h / 3.3 - 1));
      // nudge off the wall; the sign barely matters at this size
      pos.push(x + (dz / len) * 0.6, l.base + floor * 3.3 - 1.4, z - (dx / len) * 0.6);
      const c = warm[hash(k + w * 5) < 0.85 ? Math.floor(hash(k * 5 + w) * 3) : 3], dim = 1.1 + hash(k * 17 + w) * 0.9;
      col.push(c.r * dim, c.g * dim, c.b * dim);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
