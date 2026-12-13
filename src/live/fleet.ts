/**
 * Moves vehicles between reports. The approach follows Living Boston's web/src/live/fleet.ts (MIT):
 * ground vehicles slide along their route from the shown position to the new fix over one reporting
 * interval and never run ahead of the data; aircraft are dead-reckoned from speed and track for a short while.
 */
import * as THREE from 'three';
import type { Entity } from '../adapters/types.ts';
import type { AdapterContext } from '../adapters/types.ts';
import { routeShape } from '../adapters/buses.ts';
import { toX, toZ } from '../engine/geo.ts';
import { busGeometry, trainGeometry, Batch } from './models.ts';
import { PlanePool } from './aircraft-model.ts';
import { occludedByScene } from '../engine/uniforms.ts';
import { trainsAt, pointAt, type MetroData } from './metro-sim.ts';

const EXT = 10240;
const AIR_RANGE = 14000;
const D2R = Math.PI / 180;

interface Path { xz: Float32Array; cum: Float32Array }
interface Track {
  e: Entity;
  // aircraft: last fix and the error being blended out
  fx: number; fy: number; fz: number; ft: number; err: THREE.Vector3; errT: number;
  // buses: arc-length animation along the route (or straight lerp without a route)
  s0: number; s1: number; a0: number; a1: number; p0: THREE.Vector3; p1: THREE.Vector3;
  pos: THREE.Vector3; heading: number; seen: number;
}

export interface Shown { id: string; kind: Entity['kind']; pos: THREE.Vector3; heading: number; entity?: Entity; label: string; props: Entity['props'] }

export class Fleet {
  group = new THREE.Group();
  air: PlanePool;
  bus = new Batch(busGeometry(12), 600);
  trolley = new Batch(busGeometry(12), 300);
  metro = new Batch(trainGeometry(6, 17.5), 200);
  ghost = new Batch(trainGeometry(6, 17.5), 200, { emissive: 0x333333 });
  tram = new Batch(trainGeometry(5, 6.4), 120);
  enabled: Record<string, boolean> = { aircraft: true, buses: true, metro: true };
  /** planes beyond this distance from the centre are not drawn (the map ends ~10 km out) */
  airRange = AIR_RANGE;
  shown = new Map<string, Shown>();
  private tracks = new Map<string, Track>();
  private paths = new Map<number, Path | null>();
  private metroData: MetroData | null = null;
  private col = new THREE.Color();

  constructor(private ctx: AdapterContext, private heightAt: (x: number, z: number) => number, private now: () => number, overlay: THREE.Object3D, public underground: THREE.Object3D = new THREE.Group()) {
    this.air = new PlanePool(this.group, overlay);
    for (const b of [this.bus, this.trolley, this.metro, this.tram]) this.group.add(b.mesh);
    // underground trains live in their own layer, seen through the frosted ground (engine.underground)
    this.underground.add(this.ghost.mesh);
    occludedByScene(this.ghost.mesh.material as THREE.Material);
  }

  setMetro(d: MetroData) { this.metroData = d; }

  /** Vehicles glow softly at night so they stay readable against the dark city. */
  setNightGlow(k: number) {
    for (const b of [this.bus, this.trolley, this.metro, this.tram]) {
      const m = b.mesh.material as THREE.MeshLambertMaterial;
      m.emissive.setScalar(0.55 * k);
    }
  }

  /** New observations for one source. */
  ingest(source: string, entities: Entity[], pollMs: number) {
    const wall = Date.now(), seen = new Set<string>();
    for (const e of entities) {
      if (e.kind !== 'aircraft' && e.kind !== 'bus' && e.kind !== 'trolley') continue;
      if (wall - e.t > 5 * 60e3) continue; // a stale fix is worse than nothing
      seen.add(e.id);
      const x = toX(e.lon), z = toZ(e.lat);
      let t = this.tracks.get(e.id);
      if (e.kind === 'aircraft') {
        const y = Math.max(e.alt ?? 0, this.heightAt(x, z) + 2);
        if (!t) {
          t = this.newTrack(e, x, y, z);
        } else {
          // keep the plane where it is on screen and blend away the jump over two seconds
          const shown = t.pos.clone();
          t.e = e;
          t.fx = x; t.fy = y; t.fz = z; t.ft = e.t;
          const pred = this.deadReckon(t, wall);
          t.err.copy(shown).sub(pred);
          t.errT = performance.now();
        }
        t.e = e;
      } else {
        const y = this.heightAt(x, z);
        if (!t) {
          t = this.newTrack(e, x, y, z);
          this.ensurePath(e);
        } else {
          // ground vehicles: move from where they are drawn to the new fix over about one poll interval
          const code = Number(e.props.routeCode);
          const path = this.paths.get(code);
          const now = performance.now();
          if (path) {
            const sNew = project(path, x, z, t.s1);
            t.s0 = this.currentS(t, now);
            t.s1 = sNew;
          }
          t.p0.copy(t.pos); t.p1.set(x, y, z);
          t.a0 = now; t.a1 = now + Math.min(pollMs, 20e3);
          if (e.heading != null && !path) t.heading = e.heading;
        }
        t.e = e;
      }
      t.seen = wall;
    }
    // drop vehicles of this source that disappeared from the feed
    for (const [id, t] of this.tracks) {
      const src = t.e.kind === 'aircraft' ? 'aircraft' : 'buses';
      if (src === source && !seen.has(id)) this.tracks.delete(id);
    }
  }

  private newTrack(e: Entity, x: number, y: number, z: number): Track {
    const t: Track = {
      e, fx: x, fy: y, fz: z, ft: e.t, err: new THREE.Vector3(), errT: 0,
      s0: -1, s1: -1, a0: 0, a1: 0, p0: new THREE.Vector3(x, y, z), p1: new THREE.Vector3(x, y, z),
      pos: new THREE.Vector3(x, y, z), heading: e.heading ?? 0, seen: Date.now(),
    };
    this.tracks.set(e.id, t);
    return t;
  }

  private ensurePath(e: Entity) {
    const code = Number(e.props.routeCode);
    if (!code || this.paths.has(code)) return;
    this.paths.set(code, null);
    routeShape(this.ctx, code).then((pts) => {
      if (pts.length < 2) return;
      const xz = new Float32Array(pts.length * 2), cum = new Float32Array(pts.length);
      pts.forEach(([lat, lon], i) => {
        xz[i * 2] = toX(lon); xz[i * 2 + 1] = toZ(lat);
        if (i) cum[i] = cum[i - 1] + Math.hypot(xz[i * 2] - xz[i * 2 - 2], xz[i * 2 + 1] - xz[i * 2 - 1]);
      });
      this.paths.set(code, { xz, cum });
    }).catch(() => this.paths.delete(code));
  }

  private currentS(t: Track, now: number) {
    if (t.s0 < 0) return t.s1;
    const f = Math.min(1, Math.max(0, (now - t.a0) / Math.max(1, t.a1 - t.a0)));
    return t.s0 + (t.s1 - t.s0) * f;
  }

  private deadReckon(t: Track, wall: number) {
    const e = t.e, dt = Math.min(25, Math.max(0, (wall - t.ft) / 1000)), v = e.speed ?? 0, h = (e.heading ?? 0) * D2R;
    return new THREE.Vector3(t.fx + Math.sin(h) * v * dt, t.fy, t.fz - Math.cos(h) * v * dt);
  }

  tick(camera: THREE.Camera) {
    const wall = Date.now(), now = performance.now();
    const cam = camera.position;
    this.shown.clear();
    for (const b of [this.bus, this.trolley, this.metro, this.ghost, this.tram]) b.begin();
    this.air.begin();

    for (const [id, t] of this.tracks) {
      const e = t.e;
      if (e.kind === 'aircraft') {
        if (!this.enabled.aircraft) continue;
        const p = this.deadReckon(t, wall);
        const k = Math.max(0, 1 - (now - t.errT) / 2000);
        p.addScaledVector(t.err, k * k);
        t.pos.copy(p);
        // the model ends ~10 km out: draw planes over it and a little beyond, not ones landing 20 km away
        if (Math.hypot(p.x, p.z) > this.airRange) continue;
        const d = cam.distanceTo(p), scale = THREE.MathUtils.clamp(d / 2600, 1, 5);
        const climb = Number(e.props.vsFpm ?? 0) * 0.00508; // m/s
        const pitch = Math.atan2(climb, Math.max(30, e.speed ?? 60));
        this.air.get(id).place(p, e.heading ?? 0, pitch, scale, now);
        this.shown.set(id, { id, kind: e.kind, pos: p, heading: e.heading ?? 0, entity: e, label: e.label, props: e.props });
      } else {
        if (!this.enabled.buses) continue;
        const path = this.paths.get(Number(e.props.routeCode));
        let heading = t.heading;
        if (path && t.s1 >= 0) {
          const s = this.currentS(t, now), pt = along(path, s);
          t.pos.set(pt.x, this.heightAt(pt.x, pt.z), pt.z);
          heading = pt.heading;
        } else if (path && t.s1 < 0) {
          t.s1 = project(path, t.p1.x, t.p1.z, -1);
          continue;
        } else {
          const f = Math.min(1, Math.max(0, (now - t.a0) / Math.max(1, t.a1 - t.a0)));
          t.pos.lerpVectors(t.p0, t.p1, f);
        }
        t.heading = heading;
        if (Math.abs(t.pos.x) > EXT || Math.abs(t.pos.z) > EXT) continue;
        const d = cam.distanceTo(t.pos), scale = THREE.MathUtils.clamp(d / 1100, 1, 6);
        const trolley = e.kind === 'trolley';
        this.col.setHex(trolley ? 0xf2b705 : 0x2f6fbf);
        (trolley ? this.trolley : this.bus).push(id, t.pos.x, t.pos.y + 0.2, t.pos.z, heading, scale, this.col);
        this.shown.set(id, { id, kind: e.kind, pos: t.pos.clone(), heading, entity: e, label: e.label, props: e.props });
      }
    }

    if (this.metroData && this.enabled.metro) {
      for (const tr of trainsAt(this.metroData, this.now())) {
        const p = pointAt(tr.pattern, tr.s);
        if (Math.abs(p.x) > EXT || Math.abs(p.z) > EXT) continue;
        // look a little ahead along the track for a stable heading
        const q = pointAt(tr.pattern, tr.s + 15);
        const heading = (Math.atan2(q.x - p.x, -(q.z - p.z)) * 180) / Math.PI;
        const pos = new THREE.Vector3(p.x, this.heightAt(p.x, p.z) + (p.tunnel ? 1.5 : 0.4), p.z);
        const d = cam.distanceTo(pos), scale = THREE.MathUtils.clamp(d / 2600, 1, 3.5);
        this.col.set(tr.line.colour);
        const batch = tr.line.kind === 'tram' ? this.tram : p.tunnel ? this.ghost : this.metro;
        if (batch !== this.ghost) this.col.lerp(new THREE.Color(0xe8ecef), 0.35);
        batch.push(tr.id, pos.x, pos.y, pos.z, heading, scale, this.col);
        const st = tr.pattern.stops;
        this.shown.set(tr.id, {
          id: tr.id, kind: tr.line.kind === 'tram' ? 'tram' : 'metro', pos, heading, label: tr.line.id,
          props: { line: tr.line.id, towards: st.at(-1), next: st[Math.min(tr.stop + (tr.dwelling ? 0 : 1), st.length - 1)], status: tr.dwelling ? 'at station' : 'moving', underground: p.tunnel, basis: 'scheduled' },
        });
      }
    }
    for (const b of [this.bus, this.trolley, this.metro, this.ghost, this.tram]) b.end();
    this.air.end();
  }

  /** Raycast pick: returns the shown vehicle under the pointer. */
  pick(ray: THREE.Raycaster): Shown | null {
    const planeHit = ray.intersectObjects(this.air.meshes.filter((m) => m.visible), true)[0];
    if (planeHit) {
      let o: THREE.Object3D | null = planeHit.object;
      while (o && !o.userData.id) o = o.parent;
      if (o) return this.shown.get(o.userData.id) ?? null;
    }
    const meshes = [this.bus, this.trolley, this.metro, this.ghost, this.tram];
    let best: { d: number; id: string } | null = null;
    for (const b of meshes) {
      if (!b.mesh.count) continue;
      b.mesh.computeBoundingSphere();
      for (const h of ray.intersectObject(b.mesh, false)) {
        if (h.instanceId != null && (!best || h.distance < best.d)) best = { d: h.distance, id: b.ids[h.instanceId] };
      }
    }
    if (best) return this.shown.get(best.id) ?? null;
    // generous fallback: nearest vehicle to the ray within a few pixels' worth of distance
    let near: Shown | null = null, nd = Infinity;
    for (const s of this.shown.values()) {
      const d = ray.ray.distanceToPoint(s.pos), lim = ray.ray.origin.distanceTo(s.pos) * 0.012;
      if (d < lim && d < nd) { nd = d; near = s; }
    }
    return near;
  }

  counts() {
    const c: Record<string, number> = {};
    for (const s of this.shown.values()) c[s.kind] = (c[s.kind] ?? 0) + 1;
    return c;
  }
}

function project(p: Path, x: number, z: number, hint: number) {
  let best = 0, bd = Infinity;
  const n = p.cum.length;
  for (let i = 0; i < n - 1; i++) {
    const ax = p.xz[i * 2], az = p.xz[i * 2 + 1], bx = p.xz[i * 2 + 2], bz = p.xz[i * 2 + 3];
    const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1;
    const f = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / L2));
    const px = ax + ex * f, pz = az + ez * f;
    let d = (px - x) ** 2 + (pz - z) ** 2;
    const s = p.cum[i] + Math.sqrt(L2) * f;
    // prefer not to run backwards along the route when two candidates are close (loops, return legs)
    if (hint >= 0 && s < hint - 30) d += 400;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

function along(p: Path, s: number) {
  const c = p.cum, n = c.length;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const f = Math.min(1, Math.max(0, (s - c[lo]) / (c[hi] - c[lo] || 1)));
  const ax = p.xz[lo * 2], az = p.xz[lo * 2 + 1], bx = p.xz[hi * 2], bz = p.xz[hi * 2 + 1];
  return { x: ax + (bx - ax) * f, z: az + (bz - az) * f, heading: (Math.atan2(bx - ax, -(bz - az)) * 180) / Math.PI };
}
