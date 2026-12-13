import * as THREE from 'three';

/*
 * Roof shapes for OSM Simple 3D Buildings. Each shape is a height field over the footprint, in a frame aligned
 * with the ridge (u along it, v across): the footprint is triangulated, subdivided, and lifted by the field, so
 * any footprint gets a plausible gabled, hipped, pyramidal, skillion, dome or barrel roof. Walls take their top
 * from the same field, which closes gable ends.
 */
export const enum Roof { Flat = 0, Gabled = 1, Hipped = 2, Pyramidal = 3, Skillion = 4, Dome = 5, Round = 6 }

export interface RoofFrame { cu: number; cv: number; hl: number; hw: number; ca: number; sa: number }

/** ring: flat [x0, z0, x1, z1, ...] in world metres; ridge: radians in the x/z plane */
export function frameOf(ring: ArrayLike<number>, ridge: number): RoofFrame {
  const ca = Math.cos(ridge), sa = Math.sin(ridge);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const u = ring[i] * ca + ring[i + 1] * sa, v = -ring[i] * sa + ring[i + 1] * ca;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  return { cu: (u0 + u1) / 2, cv: (v0 + v1) / 2, hl: Math.max(0.1, (u1 - u0) / 2), hw: Math.max(0.1, (v1 - v0) / 2), ca, sa };
}

/** Height of the roof above the eaves at world (x, z). */
export function roofHeight(shape: number, f: RoofFrame, rh: number, x: number, z: number) {
  const u = x * f.ca + z * f.sa - f.cu, v = -x * f.sa + z * f.ca - f.cv;
  const au = Math.min(1, Math.abs(u) / f.hl), av = Math.min(1, Math.abs(v) / f.hw);
  switch (shape) {
    case Roof.Gabled: return rh * (1 - av);
    case Roof.Hipped: return rh * Math.max(0, Math.min(1 - av, (f.hl - Math.abs(u)) / f.hw));
    case Roof.Pyramidal: return rh * Math.max(0, Math.min(1 - au, 1 - av));
    case Roof.Skillion: return rh * (Math.max(-1, Math.min(1, v / f.hw)) * 0.5 + 0.5);
    case Roof.Dome: return rh * Math.sqrt(Math.max(0, 1 - au * au - av * av));
    case Roof.Round: return rh * Math.sqrt(Math.max(0, 1 - av * av));
    default: return 0;
  }
}

/**
 * Roof triangles for a footprint (points in (x, z)), subdivided until edges are below `maxEdge`.
 * Calls put(x, y, z, nx, ny, nz) for each vertex, three per triangle, facing up.
 */
export function roofMesh(pts: THREE.Vector2[], caps: number[][], shape: number, f: RoofFrame, rh: number, yEaves: number,
  put: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => void) {
  const size = Math.max(f.hl, f.hw);
  const maxEdge = shape === Roof.Dome || shape === Roof.Round ? Math.max(0.6, size / 6) : Math.max(1, size / 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const emit = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
    a.set(ax, yEaves + roofHeight(shape, f, rh, ax, az), az);
    b.set(bx, yEaves + roofHeight(shape, f, rh, bx, bz), bz);
    c.set(cx, yEaves + roofHeight(shape, f, rh, cx, cz), cz);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    if (n.y < 0) { n.negate(); const t = b.clone(); b.copy(c); c.copy(t); }
    n.normalize();
    put(a.x, a.y, a.z, n.x, n.y, n.z); put(b.x, b.y, b.z, n.x, n.y, n.z); put(c.x, c.y, c.z, n.x, n.y, n.z);
  };
  const split = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number, depth: number) => {
    const lab = Math.hypot(bx - ax, bz - az), lbc = Math.hypot(cx - bx, cz - bz), lca = Math.hypot(ax - cx, az - cz);
    if (depth > 5 || Math.max(lab, lbc, lca) <= maxEdge) return emit(ax, az, bx, bz, cx, cz);
    // split the longest edge
    if (lab >= lbc && lab >= lca) { const mx = (ax + bx) / 2, mz = (az + bz) / 2; split(ax, az, mx, mz, cx, cz, depth + 1); split(mx, mz, bx, bz, cx, cz, depth + 1); }
    else if (lbc >= lca) { const mx = (bx + cx) / 2, mz = (bz + cz) / 2; split(ax, az, bx, bz, mx, mz, depth + 1); split(ax, az, mx, mz, cx, cz, depth + 1); }
    else { const mx = (cx + ax) / 2, mz = (cz + az) / 2; split(ax, az, bx, bz, mx, mz, depth + 1); split(mx, mz, bx, bz, cx, cz, depth + 1); }
  };
  // pts are (x, north); world z = -north
  for (const [i, j, k] of caps) split(pts[i].x, -pts[i].y, pts[j].x, -pts[j].y, pts[k].x, -pts[k].y, 0);
}
