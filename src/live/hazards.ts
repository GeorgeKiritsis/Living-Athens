import * as THREE from 'three';
import type { Entity } from '../adapters/types.ts';
import { toX, toZ } from '../engine/geo.ts';

/** Earthquake rings and fire glows placed in the scene (when close enough to be on screen). */
export class Hazards {
  group = new THREE.Group();
  quakes: Entity[] = [];
  fires: Entity[] = [];
  enabled = { quakes: true, fires: true };
  private ringGeo = new THREE.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2);
  private rings: THREE.Mesh[] = [];
  private glows: THREE.Sprite[] = [];
  private smoke: THREE.Points;
  private smokeSeeds = new Float32Array(1200 * 4);
  private glowTex = radialTexture();
  /** camera shake amplitude in metres; set when a strong nearby quake arrives */
  shake = 0;
  private seenQuakes = new Set<string>();

  constructor(private heightAt: (x: number, z: number) => number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(1200 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.smoke = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x6b625a, size: 90, map: this.glowTex, transparent: true, opacity: 0.35, depthWrite: false }));
    this.smoke.frustumCulled = false;
    for (let i = 0; i < 1200; i++) this.smokeSeeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    this.group.add(this.smoke);
  }

  setQuakes(list: Entity[], first: boolean) {
    this.quakes = list.sort((a, b) => b.t - a.t);
    for (const q of list) {
      const fresh = !this.seenQuakes.has(q.id);
      this.seenQuakes.add(q.id);
      if (!fresh || first) continue;
      // a strong quake near Athens that just happened shakes the model
      const km = Math.hypot(toX(q.lon), toZ(q.lat)) / 1000, mag = Number(q.props.mag ?? 0);
      if (mag >= 4 && km < 100 && Date.now() - q.t < 15 * 60e3) this.shake = Math.min(25, (mag - 3) * 6);
    }
    this.rebuildRings();
  }

  setFires(list: Entity[]) {
    this.fires = list;
    for (const s of this.glows) this.group.remove(s);
    this.glows = [];
    for (const f of list) {
      const x = toX(f.lon), z = toZ(f.lat);
      if (Math.hypot(x, z) > 40000) continue;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xff6a1a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      const y = Math.abs(x) < 10240 && Math.abs(z) < 10240 ? this.heightAt(x, z) : 0;
      s.position.set(x, y + 40, z);
      s.scale.setScalar(260 + Math.min(600, Number(f.props.frpMW ?? 10) * 6));
      s.userData.entity = f;
      this.glows.push(s);
      this.group.add(s);
    }
  }

  private rebuildRings() {
    for (const r of this.rings) this.group.remove(r);
    this.rings = [];
    for (const q of this.quakes.slice(0, 40)) {
      const x = toX(q.lon), z = toZ(q.lat);
      if (Math.hypot(x, z) > 120000) continue;
      const mat = new THREE.MeshBasicMaterial({ color: 0xff4d3a, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, fog: false });
      const m = new THREE.Mesh(this.ringGeo, mat);
      m.position.set(x, 5, z);
      m.userData.entity = q;
      this.rings.push(m);
      this.group.add(m);
    }
  }

  tick(dt: number, camera: THREE.Camera) {
    const t = performance.now() / 1000;
    for (const r of this.rings) {
      r.visible = this.enabled.quakes;
      const q = r.userData.entity as Entity, mag = Number(q.props.mag ?? 1);
      const ph = (t * 0.6 + (q.t % 997) / 997) % 1;
      r.scale.setScalar(300 + mag * mag * 260 * ph);
      (r.material as THREE.MeshBasicMaterial).opacity = (1 - ph) * 0.85;
    }
    for (const s of this.glows) {
      s.visible = this.enabled.fires;
      (s.material as THREE.SpriteMaterial).opacity = 0.75 + Math.sin(t * 7 + s.position.x) * 0.15;
    }
    // smoke columns over each fire, leaning downwind
    const P = this.smoke.geometry.attributes.position.array as Float32Array;
    const n = this.glows.length;
    this.smoke.visible = this.enabled.fires && n > 0;
    if (n) {
      for (let i = 0; i < 1200; i++) {
        const g = this.glows[i % n], sd = this.smokeSeeds, k = (sd[i * 4] + t * 0.05 * (0.6 + sd[i * 4 + 1])) % 1;
        P[i * 3] = g.position.x + (sd[i * 4 + 2] - 0.5) * 120 + k * 500;
        P[i * 3 + 1] = g.position.y + k * 1400;
        P[i * 3 + 2] = g.position.z + (sd[i * 4 + 3] - 0.5) * 120 - k * 200;
      }
      this.smoke.geometry.attributes.position.needsUpdate = true;
    }
    if (this.shake > 0.01) {
      camera.position.x += (Math.random() - 0.5) * this.shake;
      camera.position.y += (Math.random() - 0.5) * this.shake * 0.5;
      this.shake *= Math.pow(0.35, dt);
    }
  }

  pick(ray: THREE.Raycaster): Entity | null {
    const hits = ray.intersectObjects([...this.glows, ...this.rings], false);
    return (hits[0]?.object.userData.entity as Entity) ?? null;
  }
}

function radialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
