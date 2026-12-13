import * as THREE from 'three';
import { fetchPack } from './pack.ts';
import { RELIEF } from './terrain.ts';
import { toX, toZ } from './geo.ts';
import { Roof, frameOf, roofHeight, roofMesh } from './roofs.ts';

/*
 * Buildings, styled and tiled the way ThreadAI's landing city does it: white walls, roofs carrying the colour
 * (Plaka's terracotta and ochre around the rock, cooling into pale blues further out), one mesh per 350 m tile
 * so the GPU culls by frustum, and levels of detail like a game: every building near the camera, merged blocks
 * further out, nothing inside the far fog.
 */
const WALL = new THREE.Color('#D6CEBB'); // Living DC's warm stone
const YARD = new THREE.Color('#B9B09C');
const ROOFS_NEAR = ['#B8775D', '#C08A6A', '#AEA592', '#B9B19D', '#A86B55', '#C6BEA9'].map((c) => new THREE.Color(c)); // brick and terracotta around Plaka
const ROOFS_FAR = ['#AEA592', '#A39A87', '#B7AF9C', '#988F7C', '#BDB5A2', '#8F8A80'].map((c) => new THREE.Color(c));
const CHURCH = new THREE.Color('#B06E52');
export const LOD_NEAR = 2300; // beyond this a tile shows merged blocks instead of buildings
export const LOD_FAR = 9000; // beyond this a tile is not drawn
const PARTHENON = { x: toX(23.72661), z: toZ(37.97153) };

const hash = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

interface Lot { ring: Float32Array; base: number; h: number; kind: number; seed: number; mh: number; roof: number; roofh: number; ridge: number; wcol: number; rcol: number }

export async function loadBuildings() {
  const { arrays, meta } = await fetchPack('buildings.bin.gz');
  const cnt = arrays.cnt as Uint16Array, hh = arrays.h as Uint16Array, base = arrays.base as Int16Array;
  const kind = arrays.kind as Uint8Array, seed = arrays.seed as Uint8Array, d = arrays.xz as Int16Array;
  const tileArr = arrays.tile as Uint16Array, lod = arrays.lod as Uint8Array;
  const minh = arrays.minh as Uint16Array, roof = arrays.roof as Uint8Array, roofh = arrays.roofh as Uint16Array;
  const ridge = arrays.ridge as Uint8Array, wcol = arrays.wcol as Uint16Array, rcol = arrays.rcol as Uint16Array;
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
    const lot: Lot = {
      ring, base: (base[b] / 10) * RELIEF, h: hh[b] / 10, kind: kind[b], seed: seed[b] + b * 256,
      mh: minh[b] / 10, roof: roof[b], roofh: roofh[b] / 10, ridge: (ridge[b] / 255) * Math.PI, wcol: wcol[b], rcol: rcol[b],
    };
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

/** An OSM colour (RGB565, 0 = untagged), softened 35% toward the palette so landmarks stay in style. */
function tagged(c565: number, toward: THREE.Color) {
  const c = new THREE.Color(((c565 >> 11) & 31) / 31, ((c565 >> 5) & 63) / 63, (c565 & 31) / 31);
  c.convertSRGBToLinear();
  return c.lerp(toward, 0.35);
}

function wallFor(l: Lot) {
  return l.wcol ? tagged(l.wcol, WALL) : WALL;
}

function roofFor(l: Lot, cx: number, cz: number) {
  if (l.rcol) return tagged(l.rcol, ROOFS_FAR[1]);
  // a coloured building with no roof colour: its flat top reads as the same stone, a shade darker
  if (l.wcol) return tagged(l.wcol, WALL).multiplyScalar(0.9);
  if (l.h < 4) return YARD;
  if (l.kind === 2) return CHURCH;
  const warm = 1 - THREE.MathUtils.smoothstep(Math.hypot(cx - PARTHENON.x, cz - PARTHENON.z), 450, 1300);
  const pal = hash(l.seed) < warm ? ROOFS_NEAR : ROOFS_FAR;
  return pal[Math.floor(hash(l.seed + 7) * pal.length)];
}

/**
 * All lots of a tile in one pass: walls as quads, roofs triangulated, colours per vertex (after ThreadAI's
 * plotsGeometry). Building parts start at their min_height and carry their OSM roof shape.
 */
function plotsGeometry(lots: Lot[]) {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  let c: THREE.Color = WALL;
  const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    pos.push(x, y, z); nor.push(nx, ny, nz); col.push(c.r, c.g, c.b);
  };
  for (const l of lots) {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < l.ring.length; i += 2) pts.push(new THREE.Vector2(l.ring[i], -l.ring[i + 1])); // (x, north)
    if (pts.length < 3) continue;
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const caps = THREE.ShapeUtils.triangulateShape(pts, []);
    if (!caps.length) continue;
    const y0 = l.mh > 0.3 ? l.base + l.mh : l.base - 3, yTop = l.base + l.h;
    const shaped = l.roof !== Roof.Flat && l.roofh > 0.2;
    const y1 = shaped ? yTop - l.roofh : yTop;
    const f = shaped ? frameOf(l.ring, l.ridge) : null;
    // walls: tops follow the roof field so gable ends close; long edges are split so the field can bend them
    c = wallFor(l);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, nx = dy / len, nz = dx / len;
      const steps = f && (l.roof === Roof.Gabled || l.roof === Roof.Skillion || l.roof === Roof.Round) ? Math.max(1, Math.ceil(len / 1.5)) : 1;
      for (let s = 0; s < steps; s++) {
        const ax = p.x + (dx * s) / steps, ay = p.y + (dy * s) / steps, bx = p.x + (dx * (s + 1)) / steps, by = p.y + (dy * (s + 1)) / steps;
        const ta = y1 + (f ? roofHeight(l.roof, f, l.roofh, ax, -ay) : 0), tb = y1 + (f ? roofHeight(l.roof, f, l.roofh, bx, -by) : 0);
        // world: X = x, Z = -y; counter-clockwise rings give outward-facing quads
        put(ax, y0, -ay, nx, 0, nz); put(bx, y0, -by, nx, 0, nz); put(bx, tb, -by, nx, 0, nz);
        put(ax, y0, -ay, nx, 0, nz); put(bx, tb, -by, nx, 0, nz); put(ax, ta, -ay, nx, 0, nz);
      }
    }
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    c = roofFor(l, cx / pts.length, -cy / pts.length);
    if (f) roofMesh(pts, caps, l.roof, f, l.roofh, y1, put);
    else {
      for (const [a, b2, dd] of caps) {
        // a counter-clockwise triangle in (x, y) faces +Y once mapped to (x, -y)
        const ccw = (pts[b2].x - pts[a].x) * (pts[dd].y - pts[a].y) - (pts[b2].y - pts[a].y) * (pts[dd].x - pts[a].x) > 0;
        const [m, n] = ccw ? [b2, dd] : [dd, b2];
        put(pts[a].x, y1, -pts[a].y, 0, 1, 0); put(pts[m].x, y1, -pts[m].y, 0, 1, 0); put(pts[n].x, y1, -pts[n].y, 0, 1, 0);
      }
      // parts lifted off the ground (porticoes, upper storeys) also need an underside
      if (l.mh > 0.3) for (const [a, b2, dd] of caps) { put(pts[a].x, y0, -pts[a].y, 0, -1, 0); put(pts[dd].x, y0, -pts[dd].y, 0, -1, 0); put(pts[b2].x, y0, -pts[b2].y, 0, -1, 0); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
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
    // building parts are pieces of one landmark (columns, wings, cornices): only the big ones get a few windows
    let area = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += l.ring[i * 2] * l.ring[j * 2 + 1] - l.ring[j * 2] * l.ring[i * 2 + 1]; }
    if (l.kind === 1 && Math.abs(area) / 2 < 150) return;
    const lit = Math.min(12, Math.round((l.h / 3.3) * (0.7 + hash(k * 3.1) * 1.1) * dens * (l.kind === 1 ? 0.35 : 1)));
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
