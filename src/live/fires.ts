import * as THREE from 'three';
import type { Entity } from '../adapters/types.ts';
import { toX, toZ } from '../engine/geo.ts';

/** Fire hotspots placed in the scene as glows with smoke (when close enough to be on screen). */
export class Hazards {
  group = new THREE.Group();
  fires: Entity[] = [];
  enabled = { fires: true };
  private glows: THREE.Sprite[] = [];
  private smoke: THREE.Points;
  private smokeSeeds = new Float32Array(1200 * 4);
  private glowTex = radialTexture();

  constructor(private heightAt: (x: number, z: number) => number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(1200 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.smoke = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x6b625a, size: 90, map: this.glowTex, transparent: true, opacity: 0.35, depthWrite: false }));
    this.smoke.frustumCulled = false;
    for (let i = 0; i < 1200; i++) this.smokeSeeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    this.group.add(this.smoke);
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

  tick() {
    const t = performance.now() / 1000;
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
  }

  pick(ray: THREE.Raycaster): Entity | null {
    const hits = ray.intersectObjects(this.glows, false);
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
