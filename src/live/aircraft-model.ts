import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * A small airliner, from ThreadAI's landing city: lathed fuselage, swept tapered wings and tailplane, a coloured
 * fin, engines under the wings (nose = +x, up = +y), red/green nav lights and a white strobe, and a contrail
 * that thins out behind it.
 */
const planeMat = new THREE.MeshStandardMaterial({ color: '#f7f9fc', roughness: 0.38, metalness: 0.08 });
const finMat = new THREE.MeshStandardMaterial({ color: '#1877B8', roughness: 0.45 });
const engineMat = new THREE.MeshStandardMaterial({ color: '#c9d3de', roughness: 0.35, metalness: 0.2 });

const slab = (pts: number[][], depth: number, rotX: number) => {
  const sh = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.3, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -depth / 2);
  if (rotX) g.rotateX(rotX);
  return g;
};
const airframe = (() => {
  const profile = [[0, -24], [0.9, -23.2], [1.7, -20.5], [2.4, -14], [2.75, -6], [2.75, 10], [2.55, 15.5], [2.1, 19], [1.45, 21.3], [0.65, 22.8], [0, 23.3]];
  const body = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24);
  body.rotateZ(-Math.PI / 2);
  // swept, tapered wings and tailplane, drawn in (x forward, z span) and laid flat
  const wings = slab([[7, 2.4], [-7.5, 23], [-10.2, 23], [-4.2, 2.4], [-4.2, -2.4], [-10.2, -23], [-7.5, -23], [7, -2.4]], 0.6, Math.PI / 2);
  wings.translate(0, -0.9, 0);
  const tailplane = slab([[-15.5, 1], [-20.5, 8.6], [-22.4, 8.6], [-20.6, 1], [-20.6, -1], [-22.4, -8.6], [-20.5, -8.6], [-15.5, -1]], 0.45, Math.PI / 2);
  tailplane.translate(0, 0.6, 0);
  return mergeGeometries([body, wings, tailplane].map((g) => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }))!;
})();
const fin = slab([[-13.5, 1.6], [-20.6, 10.4], [-23.3, 10.4], [-22.6, 1.6]], 0.5, 0);
const engine = (() => {
  const nacelle = new THREE.LatheGeometry([[0, -3.4], [1.0, -3.2], [1.35, -1.5], [1.45, 1.6], [1.25, 3.2], [1.05, 3.3]].map(([r, y]) => new THREE.Vector2(r, y)), 18);
  nacelle.rotateZ(-Math.PI / 2);
  return nacelle;
})();
const lightTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d')!, g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const TRAIL = 90;

export class Plane {
  g = new THREE.Group();
  lights: THREE.Sprite[];
  strobe: THREE.Sprite;
  trail: THREE.Line;
  private pts: { p: THREE.Vector3; t: number }[] = [];
  private lastPt = 0;
  private seed = Math.random() * 100;
  id = '';

  constructor(scene: THREE.Object3D, overlay: THREE.Object3D) {
    this.g.add(new THREE.Mesh(airframe, planeMat), new THREE.Mesh(fin, finMat));
    for (const z of [-8.5, 8.5]) {
      const e = new THREE.Mesh(engine, engineMat);
      e.position.set(1.8, -2.4, z);
      this.g.add(e);
    }
    this.g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    // nav lights live in the overlay (after ambient occlusion) and follow the plane from points in its own frame
    const nav = (color: string, x: number, y: number, z: number, size: number) => {
      const l = new THREE.Sprite(new THREE.SpriteMaterial({ map: lightTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      l.userData.local = new THREE.Vector3(x, y, z);
      l.userData.size = size * 1.5;
      overlay.add(l);
      return l;
    };
    // nose is +x, up is +y, so the right wing points to +z (green) and the left to -z (red)
    this.lights = [nav('#ff3040', -9, -0.9, -23.4, 9), nav('#30ff70', -9, -0.9, 23.4, 9)];
    this.strobe = nav('#ffffff', -22.6, 10.6, 0, 14);
    this.lights.push(this.strobe);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 4), 4));
    this.trail = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.trail.frustumCulled = false;
    scene.add(this.g, this.trail);
    this.hide();
  }

  hide() {
    this.g.visible = false;
    for (const l of this.lights) l.visible = false;
    this.pts = [];
    this.trail.geometry.setDrawRange(0, 0);
    this.id = '';
  }

  /** heading: degrees clockwise from north; pitch radians nose-up; scale grows with distance for legibility */
  place(pos: THREE.Vector3, heading: number, pitch: number, scale: number, now: number) {
    const s = now / 1000 * 0.9 + this.seed;
    this.g.visible = true;
    this.g.position.copy(pos);
    // a slow swell with a little turbulence on top, and the wings bank with it
    this.g.rotation.set(Math.sin(s * 0.7) * 0.12 + Math.sin(s * 2.9) * 0.025, -(heading - 90) * Math.PI / 180, pitch + Math.cos(s) * 0.02, 'YZX');
    this.g.scale.setScalar(1.5 * scale);
    this.g.updateMatrixWorld();
    for (const l of this.lights) {
      l.position.copy(l.userData.local).applyMatrix4(this.g.matrixWorld);
      l.scale.setScalar(l.userData.size * scale);
    }
    this.lights[0].visible = this.lights[1].visible = true;
    this.strobe.visible = (now + this.seed * 37) % 1100 < 90;
    if (now - this.lastPt > 250) {
      this.pts.unshift({ p: pos.clone(), t: now });
      if (this.pts.length > TRAIL) this.pts.length = TRAIL;
      this.lastPt = now;
    }
    // the contrail thins out behind the plane
    this.pts = this.pts.filter((q) => now - q.t < 16000);
    const tr = this.trail.geometry.attributes;
    this.pts.forEach((q, i) => {
      (tr.position as THREE.BufferAttribute).setXYZ(i, q.p.x, q.p.y, q.p.z);
      (tr.color as THREE.BufferAttribute).setXYZW(i, 1, 1, 1, 0.75 * (1 - (now - q.t) / 16000));
    });
    this.trail.geometry.setDrawRange(0, this.pts.length);
    tr.position.needsUpdate = tr.color.needsUpdate = true;
  }
}

/** A pool of planes, matched to live aircraft by id each frame. */
export class PlanePool {
  private pool: Plane[] = [];
  private used = new Map<string, Plane>();
  private seen = new Set<string>();
  meshes: THREE.Object3D[] = [];

  constructor(private scene: THREE.Object3D, private overlay: THREE.Object3D) {}

  begin() { this.seen.clear(); }

  get(id: string) {
    this.seen.add(id);
    let p = this.used.get(id);
    if (!p) {
      p = this.pool.find((x) => !x.id) ?? new Plane(this.scene, this.overlay);
      if (!this.pool.includes(p)) { this.pool.push(p); this.meshes.push(p.g); }
      p.id = id;
      p.g.userData.id = id;
      this.used.set(id, p);
    }
    return p;
  }

  end() {
    for (const [id, p] of this.used) if (!this.seen.has(id)) { p.hide(); this.used.delete(id); }
  }

  hideAll() { for (const p of this.used.values()) p.hide(); this.used.clear(); }
}
