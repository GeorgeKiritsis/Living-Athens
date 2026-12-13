import type { Engine, View } from '../engine/scene.ts';
import type { Fleet } from '../live/fleet.ts';
import { VIEWS } from '../views.ts';
import { getLang, t } from './i18n.ts';
import type { App } from './app.ts';

interface Step {
  title: [string, string];
  body: [string, string];
  /** runs when the step opens; returns false if it can't be shown right now (it is then skipped) */
  go(ctx: { app: App; engine: Engine; fleet: Fleet }): boolean | void;
}

const pickVehicle = (fleet: Fleet, kinds: string[], near: [number, number], above = true, maxY = Infinity) => {
  let best: string | null = null, bd = Infinity;
  for (const v of fleet.shown.values()) {
    if (!kinds.includes(v.kind) || (above && v.props.underground) || v.pos.y > maxY) continue;
    const d = Math.hypot(v.pos.x - near[0], v.pos.z - near[1]);
    if (d < bd) { bd = d; best = v.id; }
  }
  return best;
};

const STEPS: Step[] = [
  {
    title: ['Welcome to Living Athens', 'Καλώς ήρθατε στη Ζωντανή Αθήνα'],
    body: ['This is central Athens right now. Planes, trains and buses move from live feeds, the sky follows the real sun and weather, and every building and tree comes from open map data.',
      'Αυτή είναι η Αθήνα τώρα. Αεροπλάνα, τρένα και λεωφορεία κινούνται από ζωντανά δεδομένα, ο ουρανός ακολουθεί τον πραγματικό ήλιο και καιρό, και κάθε κτίριο και δέντρο προέρχεται από ανοιχτά δεδομένα.'],
    go: ({ app, engine }) => { app.select(null); engine.flyTo(VIEWS.overview, 3000); },
  },
  {
    title: ['The Acropolis', 'Η Ακρόπολη'],
    body: ['The Parthenon, Erechtheion and Propylaia are modelled by hand and sit on the real rock from the Copernicus elevation model. Everything else is extruded from OpenStreetMap.',
      'Ο Παρθενώνας, το Ερέχθειο και τα Προπύλαια είναι φτιαγμένα στο χέρι πάνω στον πραγματικό βράχο από το μοντέλο εδάφους Copernicus. Όλα τα άλλα προέρχονται από το OpenStreetMap.'],
    go: ({ engine }) => engine.flyTo({ ...VIEWS.acropolis, dist: 480, azimuth: VIEWS.acropolis.azimuth + 0.6 }, 3200, true),
  },
  {
    title: ['Metro and tram, by timetable', 'Μετρό και τραμ, με το πρόγραμμα'],
    body: ['There are no live train positions in Athens, so trains run on the official STASY timetable along the real track. Underground trains show as ghosts.',
      'Δεν υπάρχουν ζωντανές θέσεις τρένων στην Αθήνα, οπότε τα τρένα κινούνται με το επίσημο πρόγραμμα της ΣΤΑΣΥ πάνω στις πραγματικές γραμμές. Τα υπόγεια φαίνονται διάφανα.'],
    go: ({ app, fleet }) => {
      // M1 runs in the open from Monastiraki out past Thissio towards Piraeus
      const id = pickVehicle(fleet, ['metro'], [-1700, 500]) ?? pickVehicle(fleet, ['tram'], [0, 1500]);
      if (!id) return false;
      app.select({ kind: fleet.shown.get(id)!.kind, id, shown: fleet.shown.get(id) });
      app.follow(id);
    },
  },
  {
    title: ['Buses and trolleys, live', 'Λεωφορεία και τρόλεϊ, ζωντανά'],
    body: ['Blue buses and yellow trolleys report their GPS positions to OASA every few seconds. Between reports they glide along their route.',
      'Τα μπλε λεωφορεία και τα κίτρινα τρόλεϊ στέλνουν τη θέση τους στον ΟΑΣΑ κάθε λίγα δευτερόλεπτα. Ανάμεσα στις αναφορές κινούνται πάνω στη διαδρομή τους.'],
    go: ({ app, fleet }) => {
      const id = pickVehicle(fleet, ['bus', 'trolley'], [0, 0]);
      if (!id) return false;
      app.select({ kind: fleet.shown.get(id)!.kind, id, shown: fleet.shown.get(id) });
      app.follow(id);
    },
  },
  {
    title: ['A real flight', 'Μια πραγματική πτήση'],
    body: ['Aircraft come from ADS-B receivers run by volunteers. Height is to scale, so arrivals into Athens International pass high over the city.',
      'Τα αεροσκάφη προέρχονται από δέκτες ADS-B εθελοντών. Το ύψος είναι σε κλίμακα, οπότε οι αφίξεις για το Ελ. Βενιζέλος περνούν ψηλά πάνω από την πόλη.'],
    go: ({ app, fleet }) => {
      // only low planes over the map (cruising jets at 11 km are all sky); skipped when none is around
      const id = pickVehicle(fleet, ['aircraft'], [0, 0], false, 3500);
      if (!id) return false;
      const v = fleet.shown.get(id)!;
      app.select({ kind: 'aircraft', id, shown: v, entity: v.entity });
      // chase view from behind and above, so the city is underneath
      app.follow(id, { dist: 1400, polar: 1.05, azimuth: ((20 - v.heading) * Math.PI) / 180 });
    },
  },
  {
    title: ['Weather and sky', 'Καιρός και ουρανός'],
    body: ['Clouds follow the current cloud cover from Open-Meteo and rain falls where the RainViewer radar sees it. The sun and moon are where they really are.',
      'Τα σύννεφα ακολουθούν την τρέχουσα νεφοκάλυψη από το Open-Meteo και η βροχή πέφτει όπου τη βλέπει το ραντάρ RainViewer. Ήλιος και φεγγάρι είναι εκεί που πραγματικά βρίσκονται.'],
    go: ({ app, engine }) => { app.select(null); engine.flyTo(VIEWS.lycabettus, 3200, true); },
  },
  {
    title: ['Earthquakes', 'Σεισμοί'],
    body: ['Greece shakes every day. The map in the corner shows the last 24 hours from EMSC and the National Observatory of Athens; a strong nearby quake shakes the model too.',
      'Η Ελλάδα σείεται κάθε μέρα. Ο χάρτης στη γωνία δείχνει τις τελευταίες 24 ώρες από το EMSC και το Αστεροσκοπείο Αθηνών· ένας ισχυρός κοντινός σεισμός κουνάει και το μοντέλο.'],
    go: ({ app }) => { app.inset.el.classList.add('flash'); setTimeout(() => app.inset.el.classList.remove('flash'), 2400); },
  },
  {
    title: ['Day into night', 'Από μέρα σε νύχτα'],
    body: ['Here the clock runs fast. As the sun sets behind Aigaleo, windows light up across the city.',
      'Εδώ το ρολόι τρέχει γρήγορα. Καθώς ο ήλιος δύει πίσω από το Αιγάλεω, τα παράθυρα ανάβουν σε όλη την πόλη.'],
    go: ({ app, engine }) => {
      engine.flyTo(VIEWS.overview, 3000);
      app.toggleNight();
    },
  },
  {
    title: ['Living Athens', 'Ζωντανή Αθήνα'],
    body: ['Athens in 3D, live, built only from open data. Click anything that moves to see what it is.',
      'Η Αθήνα σε 3D, ζωντανά, μόνο από ανοιχτά δεδομένα. Πατήστε οτιδήποτε κινείται για να δείτε τι είναι.'],
    go: ({ app, engine }) => { app.select(null); if (engine.timeOffset) app.animateTime(0, 3000); engine.flyTo({ ...VIEWS.overview, dist: 7000, polar: 0.95 }, 3500); },
  },
];

export class Tour {
  private el: HTMLElement;
  private i = -1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private paused = false;
  dwellMs = 9000;

  constructor(private app: App, private engine: Engine, private fleet: Fleet) {
    this.el = document.createElement('section');
    this.el.className = 'panel tour';
    this.el.hidden = true;
    app.root.appendChild(this.el);
  }

  get active() { return this.i >= 0; }

  start(auto = true) {
    this.app.closeDrawers();
    this.paused = !auto;
    this.show(0);
  }

  stop() {
    this.i = -1;
    this.el.hidden = true;
    if (this.timer) clearTimeout(this.timer);
    this.app.follow(null);
    this.app.select(null);
  }

  show(i: number, dir = 1): void {
    if (this.timer) clearTimeout(this.timer);
    if (i < 0) i = 0;
    if (i >= STEPS.length) return this.stop();
    this.app.following = null;
    const ok = STEPS[i].go({ app: this.app, engine: this.engine, fleet: this.fleet });
    if (ok === false) return this.show(i + dir, dir); // nothing to show for this step right now
    this.i = i;
    this.render();
    if (!this.paused) this.timer = setTimeout(() => this.show(this.i + 1), this.dwellMs);
  }

  relabel() { if (this.active) this.render(); }

  private render() {
    const s = STEPS[this.i], l = getLang() === 'el' ? 1 : 0, last = this.i === STEPS.length - 1;
    this.el.hidden = false;
    this.el.innerHTML = `<div class="progress"><i style="width:${((this.i + 1) / STEPS.length) * 100}%"></i></div>
      <span class="step">${this.i + 1} ${t('of')} ${STEPS.length}</span>
      <h2>${s.title[l]}</h2><p>${s.body[l]}</p>
      <footer><button class="back">${t('back')}</button><button class="primary next">${last ? t('finish') : t('next')}</button>
      <button class="pause">${this.paused ? t('resume') : t('pause')}</button><span class="grow"></span><button class="end">${t('endTour')}</button></footer>`;
    this.el.querySelector('.back')!.addEventListener('click', () => this.show(this.i - 1, -1));
    this.el.querySelector('.next')!.addEventListener('click', () => this.show(this.i + 1));
    this.el.querySelector('.end')!.addEventListener('click', () => this.stop());
    this.el.querySelector('.pause')!.addEventListener('click', () => {
      this.paused = !this.paused;
      if (this.paused && this.timer) clearTimeout(this.timer);
      if (!this.paused) this.timer = setTimeout(() => this.show(this.i + 1), this.dwellMs);
      this.render();
    });
  }
}

export type { View };
