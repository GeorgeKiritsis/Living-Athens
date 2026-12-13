import * as THREE from 'three';
import type { MetroData } from './metro-sim.ts';
import { occludedByScene } from '../engine/uniforms.ts';

/** The metro's tunnels as ribbons in each line's colour, a few metres under the street (underground layer). */
export function buildTunnels(data: MetroData, heightAt: (x: number, z: number) => number) {
  const group = new THREE.Group();
  group.name = 'tunnels';
  for (const line of data.lines) {
    if (line.kind === 'tram') continue;
    const pos: number[] = [];
    const W = 3.2;
    // every pattern of a line follows the same track; the longest one covers it
    const pat = line.patterns.reduce((a, b) => (b.path.length > a.path.length ? b : a));
    const P = pat.path, n = P.length / 3;
    for (let i = 0; i < n - 1; i++) {
      if (!pat.tunnel[i] || !pat.tunnel[i + 1]) continue;
      const ax = P[i * 3], az = P[i * 3 + 1], bx = P[i * 3 + 3], bz = P[i * 3 + 4];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * W / 2, nz = (dx / l) * W / 2;
      const ay = heightAt(ax, az) + 0.4, by = heightAt(bx, bz) + 0.4; // on the street surface: depth-tested against the city
      pos.push(ax + nx, ay, az + nz, bx + nx, by, bz + nz, bx - nx, by, bz - nz, ax + nx, ay, az + nz, bx - nx, by, bz - nz, ax - nx, ay, az - nz);
    }
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mat = new THREE.MeshBasicMaterial({ color: line.colour, side: THREE.DoubleSide, transparent: true, opacity: 0.6 });
    occludedByScene(mat);
    const m = new THREE.Mesh(g, mat);
    group.add(m);
  }
  return group;
}
