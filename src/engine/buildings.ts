import * as THREE from 'three';
import { fetchPack } from './pack.ts';
import { shared } from './uniforms.ts';

// Wall and roof palettes: Athens is mostly white and cream concrete with pale flat roofs.
const WALLS = [0xf1ece2, 0xece3d2, 0xe9dcc3, 0xe4d7c0, 0xefe8dc, 0xdcd6cc, 0xe8d9bf, 0xf3eee6];
const ROOFS = [0xd9d3c8, 0xd2ccc0, 0xdcd5c9, 0xcfc9bd];
const KIND_WALL: Record<number, number> = { 1: 0xeee4d0, 2: 0xead3ac, 3: 0xe6ddcd, 5: 0xddd2bd, 7: 0xd6d2cb };
const KIND_ROOF: Record<number, number> = { 2: 0xb56a48, 5: 0xcfc4ae, 7: 0xbfbab2 };

export interface BuildingInfo { h: number; kind: number }

/** Extrudes the baked footprints into a handful of merged meshes (one per km cell, so the GPU can cull them). */
export async function loadBuildings(heightAt: (x: number, z: number) => number) {
  const { arrays, meta } = await fetchPack('buildings.bin.gz');
  const cnt = arrays.cnt as Uint16Array, hh = arrays.h as Uint16Array, base = arrays.base as Int16Array;
  const kind = arrays.kind as Uint8Array, seed = arrays.seed as Uint8Array, d = arrays.xz as Int16Array;
  const q = meta.q as number;

  // Decode delta-coded rings into absolute coordinates.
  const xz = new Float32Array(d.length);
  let k = 0;
  for (let b = 0; b < cnt.length; b++) {
    let x = 0, z = 0;
    for (let i = 0; i < cnt[b]; i++, k++) {
      x = i === 0 ? d[k * 2] : x + d[k * 2];
      z = i === 0 ? d[k * 2 + 1] : z + d[k * 2 + 1];
      xz[k * 2] = x * q; xz[k * 2 + 1] = z * q;
    }
  }

  const CELL = 1024;
  type Buf = { pos: number[]; nor: number[]; col: number[] };
  const cells = new Map<number, Buf>();
  const col = new THREE.Color(), roofCol = new THREE.Color();
  const contour: THREE.Vector2[] = [];
  let off = 0;
  for (let b = 0; b < cnt.length; b++) {
    const n = cnt[b], start = off;
    off += n;
    let cx = 0, cz = 0, area = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, x0 = xz[(start + i) * 2], z0 = xz[(start + i) * 2 + 1], x1 = xz[(start + j) * 2], z1 = xz[(start + j) * 2 + 1];
      area += x0 * z1 - x1 * z0; cx += x0; cz += z0;
    }
    cx /= n; cz /= n;
    const key = Math.floor((cz + 16384) / CELL) * 64 + Math.floor((cx + 16384) / CELL);
    let buf = cells.get(key);
    if (!buf) { buf = { pos: [], nor: [], col: [] }; cells.set(key, buf); }
    const y0 = Math.min(base[b] / 10, heightAt(cx, cz)) - 1.5, y1 = base[b] / 10 + hh[b] / 10;
    const s = seed[b], kd = kind[b];
    col.setHex(KIND_WALL[kd] ?? WALLS[s % WALLS.length]);
    roofCol.setHex(KIND_ROOF[kd] ?? ROOFS[(s >> 3) % ROOFS.length]);
    const tag = kd === 2 || kd === 5 || kd === 7 ? 0 : (s | 1); // alpha channel: window seed (0 = no windows)
    // ring orientation: in x-east/z-south, area > 0 means clockwise when seen from above
    const ccw = area > 0;
    for (let i = 0; i < n; i++) {
      const a = ccw ? i : n - 1 - i, c = ccw ? (i + 1) % n : (n - 2 - i + n) % n;
      const ax = xz[(start + a) * 2], az = xz[(start + a) * 2 + 1], bx = xz[(start + c) * 2], bz = xz[(start + c) * 2 + 1];
      const ex = bx - ax, ez = bz - az, len = Math.hypot(ex, ez) || 1, nx = ez / len, nz = -ex / len;
      buf.pos.push(ax, y0, az, bx, y1, bz, bx, y0, bz, ax, y0, az, ax, y1, az, bx, y1, bz);
      for (let v = 0; v < 6; v++) { buf.nor.push(nx, 0, nz); buf.col.push(col.r, col.g, col.b, tag / 255); }
    }
    contour.length = 0;
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(xz[(start + i) * 2], xz[(start + i) * 2 + 1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const t of tris) {
      // keep the roof facing up regardless of the triangulator's winding
      const [p, q2, r] = t;
      const cross = (contour[q2].x - contour[p].x) * (contour[r].y - contour[p].y) - (contour[q2].y - contour[p].y) * (contour[r].x - contour[p].x);
      const order = cross > 0 ? [p, r, q2] : [p, q2, r]; // y-up face normal is minus the 2D cross in x/z
      for (const v of order) { buf.pos.push(contour[v].x, y1, contour[v].y); buf.nor.push(0, 1, 0); buf.col.push(roofCol.r, roofCol.g, roofCol.b, 0); }
    }
  }

  const mat = buildingMaterial();
  const group = new THREE.Group();
  group.name = 'buildings';
  let verts = 0;
  for (const buf of cells.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(buf.nor, (v) => Math.round(v * 127)), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(Uint8Array.from(buf.col, (v) => Math.round(v * 255)), 4, true));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    verts += buf.pos.length / 3;
  }
  return { group, count: cnt.length, verts };
}

/** Lambert + procedural windows by day and lit windows by night. */
export function buildingMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLamps = shared.uLamps;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; varying float vTag;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvTag = color.a; vColor = vec4(color.rgb, 1.0);')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; varying float vTag; uniform float uLamps;\nfloat hh(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float win = 0.0; vec2 cell = vec2(0.0);
        if (vTag > 0.0 && abs(vWN.y) < 0.5) {
          float u = dot(vWP.xz, vec2(-vWN.z, vWN.x));
          float fl = vWP.y / 3.2;
          cell = vec2(floor(u / 3.4), floor(fl));
          vec2 f = vec2(fract(u / 3.4), fract(fl));
          win = step(0.22, f.x) * step(f.x, 0.78) * step(0.32, f.y) * step(f.y, 0.82);
          // fade the pattern out before it aliases into noise in the distance
          float fw = max(fwidth(u / 3.4), fwidth(fl));
          win *= 1.0 - smoothstep(0.12, 0.35, fw);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.5, 0.55), win * 0.5);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vTag > 0.0 && abs(vWN.y) < 0.5) {
          // far away, lit windows blend into a warm glow instead of vanishing
          float far = 1.0 - smoothstep(0.12, 0.35, max(fwidth(dot(vWP.xz, vec2(-vWN.z, vWN.x)) / 3.4), fwidth(vWP.y / 3.2)));
          totalEmissiveRadiance += vec3(1.0, 0.7, 0.4) * uLamps * 0.035 * (1.0 - far);
        }
        if (win > 0.0) {
          float r = hh(cell + vTag * 97.0);
          totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * win * step(0.7, r) * uLamps * (0.5 + 0.7 * r);
        }`);
  };
  return mat;
}
