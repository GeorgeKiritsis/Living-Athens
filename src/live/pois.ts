import * as THREE from 'three';
import { fetchJson } from '../engine/pack.ts';
import { RELIEF } from '../engine/terrain.ts';

/*
 * Round map icons, after Living DC's bikeshare markers: a soft disc in the category's colour with a white
 * pictogram, a fixed size on screen, drawn as one Points layer per category. Bike lanes as green lines.
 */
export interface Poi { k: string; x: number; z: number; y: number; en: string; el: string; lines?: string[] }

export const POI_KINDS: Record<string, { color: string; icon: string; label: { en: string; el: string } }> = {
  metro: { color: '#3f8fd2', icon: 'M', label: { en: 'Metro stations', el: 'Σταθμοί μετρό' } },
  tram: { color: '#e08a2c', icon: 'T', label: { en: 'Tram stops', el: 'Στάσεις τραμ' } },
  bike: { color: '#5aa86b', icon: 'bike', label: { en: 'Bike racks & rentals', el: 'Ποδήλατα (θέσεις & ενοικίαση)' } },
  museum: { color: '#b07fc4', icon: 'museum', label: { en: 'Museums & galleries', el: 'Μουσεία & γκαλερί' } },
  stage: { color: '#d4a33c', icon: 'stage', label: { en: 'Theatres & cinemas', el: 'Θέατρα & σινεμά' } },
  view: { color: '#d86a5a', icon: 'view', label: { en: 'Viewpoints', el: 'Θέες' } },
};

function iconTexture(color: string, icon: string) {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 6, 0, Math.PI * 2);
  g.fillStyle = color; g.globalAlpha = 0.82; g.fill();
  g.globalAlpha = 1; g.lineWidth = 6; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.stroke();
  g.strokeStyle = g.fillStyle = '#ffffff'; g.lineWidth = 7; g.lineCap = g.lineJoin = 'round';
  const m = S / 2;
  if (icon === 'bike') {
    g.beginPath(); g.arc(m - 22, m + 12, 16, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(m + 22, m + 12, 16, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(m - 22, m + 12); g.lineTo(m - 6, m - 14); g.lineTo(m + 14, m - 14); g.lineTo(m + 22, m + 12);
    g.moveTo(m - 6, m - 14); g.lineTo(m + 2, m + 12); g.lineTo(m + 14, m - 14); g.moveTo(m - 12, m - 22); g.lineTo(m, m - 22); g.stroke();
  } else if (icon === 'museum') {
    g.beginPath(); g.moveTo(m - 30, m - 10); g.lineTo(m, m - 30); g.lineTo(m + 30, m - 10); g.closePath(); g.fill();
    for (const dx of [-20, -7, 7, 20]) g.fillRect(m + dx - 3, m - 8, 6, 28);
    g.fillRect(m - 32, m + 22, 64, 7);
  } else if (icon === 'stage') {
    g.beginPath(); g.moveTo(m - 28, m - 22); g.quadraticCurveTo(m, m - 4, m + 28, m - 22); g.lineTo(m + 24, m + 4);
    g.quadraticCurveTo(m, m + 34, m - 24, m + 4); g.closePath(); g.stroke();
    g.beginPath(); g.arc(m - 10, m - 4, 3, 0, Math.PI * 2); g.arc(m + 10, m - 4, 3, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(m, m + 10, 9, 0, Math.PI); g.stroke();
  } else if (icon === 'view') {
    g.beginPath(); g.moveTo(m - 32, m); g.quadraticCurveTo(m, m - 30, m + 32, m); g.quadraticCurveTo(m, m + 30, m - 32, m); g.stroke();
    g.beginPath(); g.arc(m, m, 10, 0, Math.PI * 2); g.fill();
  } else {
    g.font = 'bold 64px "Instrument Sans", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(icon, m, m + 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  return t;
}

export async function loadPois() {
  const data = await fetchJson<{ pois: Poi[]; cycleways: number[][] }>('pois.json.gz');
  const group = new THREE.Group();
  group.name = 'pois';
  const layers: Record<string, THREE.Points> = {};
  const byKind: Record<string, Poi[]> = {};
  for (const p of data.pois) (byKind[p.k] ??= []).push(p);
  for (const [k, list] of Object.entries(byKind)) {
    const spec = POI_KINDS[k];
    if (!spec) continue;
    const pos = new Float32Array(list.length * 3);
    list.forEach((p, i) => pos.set([p.x, p.y * RELIEF + (k === 'metro' || k === 'tram' ? 26 : 18), p.z], i * 3));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ map: iconTexture(spec.color, spec.icon), size: k === 'metro' ? 22 : 18, sizeAttenuation: false, transparent: true, alphaTest: 0.05, depthWrite: false, fog: false });
    const pts = new THREE.Points(g, mat);
    pts.renderOrder = 5;
    pts.userData = { kind: k, list };
    layers[k] = pts;
    group.add(pts);
  }
  // bike lanes: thin green lines just above the street
  const lanes = new THREE.Group();
  lanes.name = 'cycleways';
  for (const line of data.cycleways) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < line.length; i += 2) pts.push(new THREE.Vector3(line[i], 0, line[i + 1]));
    lanes.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#3fae5c', transparent: true, opacity: 0.9 })));
  }
  group.add(lanes);
  return {
    group, layers, lanes, byKind,
    /** lanes are laid on the terrain once it's known */
    drape(heightAt: (x: number, z: number) => number) {
      for (const l of lanes.children as THREE.Line[]) {
        const p = l.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)) + 1.2);
        p.needsUpdate = true;
        l.geometry.computeBoundingSphere();
      }
    },
    setVisible(kind: string, on: boolean) {
      if (kind === 'bike') lanes.visible = on;
      if (layers[kind]) layers[kind].visible = on;
    },
    /** picking with a few pixels' tolerance */
    pick(ray: THREE.Raycaster): { poi: Poi; kind: string } | null {
      ray.params.Points = { threshold: 12 };
      let best: { poi: Poi; kind: string; d: number } | null = null;
      for (const pts of Object.values(layers)) {
        if (!pts.visible) continue;
        for (const h of ray.intersectObject(pts, false)) {
          const d = h.distanceToRay ?? 1e9;
          if (h.index != null && (!best || d < best.d)) best = { poi: pts.userData.list[h.index], kind: pts.userData.kind, d };
        }
      }
      return best;
    },
  };
}
