import * as THREE from 'three';
import { toX, toZ } from '../engine/geo.ts';
import { getLang } from './i18n.ts';

interface Label { el: string; en: string; x: number; z: number; y: number; rank: number; node: HTMLElement; hidden?: boolean }

/** Landmarks drawn as map labels (rank 0 = always, higher = only when closer). */
export const LANDMARKS: [string, string, number, number, number][] = [
  ['Ακρόπολη', 'Acropolis', 37.9715, 23.7257, 0],
  ['Σύνταγμα', 'Syntagma', 37.9753, 23.7343, 0],
  ['Ομόνοια', 'Omonia', 37.9841, 23.7280, 0],
  ['Μοναστηράκι', 'Monastiraki', 37.9763, 23.7255, 0],
  ['Λυκαβηττός', 'Lycabettus', 37.9819, 23.7433, 0],
  ['Κολωνάκι', 'Kolonaki', 37.9779, 23.7410, 1],
  ['Πλάκα', 'Plaka', 37.9725, 23.7300, 1],
  ['Εθνικός Κήπος', 'National Garden', 37.9730, 23.7370, 1],
  ['Παναθηναϊκό Στάδιο', 'Panathenaic Stadium', 37.9683, 23.7411, 1],
  ['Ναός Ολυμπίου Διός', 'Temple of Olympian Zeus', 37.9693, 23.7331, 1],
  ['Αρχαία Αγορά', 'Ancient Agora', 37.9747, 23.7224, 1],
  ['Φιλοπάππου', 'Philopappos Hill', 37.9676, 23.7194, 1],
  ['Κεραμεικός', 'Kerameikos', 37.9781, 23.7185, 2],
  ['Ψυρρή', 'Psyrri', 37.9785, 23.7240, 2],
  ['Εξάρχεια', 'Exarchia', 37.9866, 23.7337, 2],
  ['Παγκράτι', 'Pangrati', 37.9680, 23.7480, 2],
  ['Κουκάκι', 'Koukaki', 37.9640, 23.7240, 2],
  ['Γκάζι', 'Gazi', 37.9786, 23.7127, 2],
  ['Μουσείο Ακρόπολης', 'Acropolis Museum', 37.9685, 23.7285, 2],
  ['Βουλή', 'Parliament', 37.9757, 23.7369, 2],
  ['Πειραιάς', 'Piraeus', 37.9420, 23.6465, 1],
  ['Φάληρο', 'Faliro', 37.9370, 23.6890, 2],
  ['Υμηττός', 'Hymettus', 37.9550, 23.8000, 1],
];

export class Labels {
  private items: Label[] = [];
  private v = new THREE.Vector3();

  private frame = 0;

  constructor(private root: HTMLElement, private heightAt: (x: number, z: number) => number) {
    for (const [el, en, lat, lon, rank] of LANDMARKS) {
      const x = toX(lon), z = toZ(lat);
      const node = document.createElement('div');
      node.className = `label r${rank}`;
      root.appendChild(node);
      this.items.push({ el, en, x, z, y: heightAt(x, z) + (rank === 0 ? 28 : 18), rank, node });
    }
    this.relabel();
  }

  relabel() {
    const l = getLang();
    for (const it of this.items) it.node.textContent = l === 'el' ? it.el : it.en;
  }

  private occluded(cam: THREE.Vector3, it: Label) {
    const N = 40;
    for (let i = 2; i < N - 1; i++) {
      const t = i / N, x = cam.x + (it.x - cam.x) * t, y = cam.y + (it.y - cam.y) * t, z = cam.z + (it.z - cam.z) * t;
      // buildings add ~15 m over the ground in the city
      if (this.heightAt(x, z) + 14 > y) return true;
    }
    return false;
  }

  tick(camera: THREE.PerspectiveCamera, w: number, h: number) {
    this.frame++;
    for (const it of this.items) {
      this.v.set(it.x, it.y, it.z);
      const d = camera.position.distanceTo(this.v);
      this.v.project(camera);
      let vis = this.v.z < 1 && Math.abs(this.v.x) < 1.05 && Math.abs(this.v.y) < 1.05 && d < [16000, 6000, 2600][it.rank];
      // not drawn on top of everything: hidden when the ground (a hill, the rock) is in the way.
      // Checked every few frames by marching along the sight line over the height field.
      if (vis && (this.frame + it.rank) % 4 === 0) it.hidden = this.occluded(camera.position, it);
      if (it.hidden) vis = false;
      it.node.style.opacity = vis ? '1' : '0';
      if (vis) it.node.style.transform = `translate(${((this.v.x + 1) / 2) * w}px, ${((1 - this.v.y) / 2) * h}px) translate(-50%, -50%)`;
    }
  }
}
