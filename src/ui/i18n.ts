/** English / Greek strings. */
export type Lang = 'en' | 'el';

const S = {
  title: { en: 'Living Athens', el: 'Ζωντανή Αθήνα' },
  tagline: { en: 'Central Athens in 3D, moving with live open data', el: 'Το κέντρο της Αθήνας σε 3D, ζωντανό με ανοιχτά δεδομένα' },
  layers: { en: 'Layers', el: 'Επίπεδα' },
  views: { en: 'Views', el: 'Θέσεις' },
  tour: { en: 'Tour', el: 'Ξενάγηση' },
  about: { en: 'About & sources', el: 'Σχετικά & πηγές' },
  live: { en: 'live', el: 'ζωντανά' },
  scheduled: { en: 'scheduled', el: 'πρόγραμμα' },
  offline: { en: 'offline', el: 'εκτός' },
  loading: { en: 'loading', el: 'φόρτωση' },
  paused: { en: 'off', el: 'κλειστό' },
  updated: { en: 'updated', el: 'ενημέρωση' },
  ago: { en: 'ago', el: 'πριν' },
  never: { en: 'not yet', el: 'όχι ακόμα' },
  follow: { en: 'Follow', el: 'Ακολούθησε' },
  stopFollow: { en: 'Stop following', el: 'Σταμάτα' },
  close: { en: 'Close', el: 'Κλείσιμο' },
  back: { en: 'Back', el: 'Πίσω' },
  next: { en: 'Next', el: 'Επόμενο' },
  finish: { en: 'Finish', el: 'Τέλος' },
  pause: { en: 'Pause', el: 'Παύση' },
  resume: { en: 'Resume', el: 'Συνέχεια' },
  endTour: { en: 'End tour', el: 'Τέλος ξενάγησης' },
  of: { en: 'of', el: 'από' },
  dayNight: { en: 'Day / night', el: 'Μέρα / νύχτα' },
  nowLive: { en: 'Back to now', el: 'Πίσω στο τώρα' },
  disclaimer: {
    en: 'An independent hobby project. Not affiliated with OASA, STASY, HNMS, NASA or any data provider. Positions can be delayed or wrong; metro and tram trains are simulated from the published timetable.',
    el: 'Ανεξάρτητο ερασιτεχνικό έργο. Δεν συνδέεται με ΟΑΣΑ, ΣΤΑΣΥ, ΕΜΥ, NASA ή άλλον πάροχο. Οι θέσεις μπορεί να καθυστερούν ή να είναι λάθος· τα τρένα μετρό και τραμ προσομοιώνονται από το δημοσιευμένο πρόγραμμα.',
  },
  mapData: { en: 'Map data', el: 'Δεδομένα χάρτη' },
  liveData: { en: 'Live data', el: 'Ζωντανά δεδομένα' },
  inspired: { en: 'Inspired by Living Boston (Philip Anderson) and Living DC.', el: 'Εμπνευσμένο από το Living Boston (Philip Anderson) και το Living DC.' },
  code: { en: 'Source code', el: 'Κώδικας' },
  // inspect labels
  altitude: { en: 'Altitude', el: 'Ύψος' },
  speed: { en: 'Speed', el: 'Ταχύτητα' },
  heading: { en: 'Heading', el: 'Πορεία' },
  type: { en: 'Aircraft', el: 'Αεροσκάφος' },
  reg: { en: 'Registration', el: 'Νηολόγιο' },
  route: { en: 'Route', el: 'Διαδρομή' },
  vehicle: { en: 'Vehicle', el: 'Όχημα' },
  towards: { en: 'Towards', el: 'Προς' },
  nextStop: { en: 'Next', el: 'Επόμενη' },
  status: { en: 'Status', el: 'Κατάσταση' },
  magnitude: { en: 'Magnitude', el: 'Μέγεθος' },
  depth: { en: 'Depth', el: 'Βάθος' },
  time: { en: 'Time', el: 'Ώρα' },
  distance: { en: 'From Athens', el: 'Από Αθήνα' },
  power: { en: 'Fire power', el: 'Ισχύς' },
  confidence: { en: 'Confidence', el: 'Βεβαιότητα' },
  source: { en: 'Source', el: 'Πηγή' },
  underground: { en: 'underground', el: 'υπόγεια' },
  observed: { en: 'Observed', el: 'Παρατήρηση' },
  scheduledNote: { en: 'Simulated from the STASY timetable, not a live position.', el: 'Προσομοίωση από το πρόγραμμα ΣΤΑΣΥ, όχι ζωντανή θέση.' },
  aircraftK: { en: 'Flight', el: 'Πτήση' },
  busK: { en: 'Bus', el: 'Λεωφορείο' },
  trolleyK: { en: 'Trolley', el: 'Τρόλεϊ' },
  metroK: { en: 'Metro', el: 'Μετρό' },
  tramK: { en: 'Tram', el: 'Τραμ' },
  fireK: { en: 'Fire hotspot', el: 'Εστία φωτιάς' },
  landmarkK: { en: 'Landmark', el: 'Μνημείο' },
} satisfies Record<string, Record<Lang, string>>;

export type Key = keyof typeof S;

// the live site is English only
let lang: Lang = 'en';

export const getLang = () => lang;
export function setLang(l: Lang) {
  lang = l === 'el' ? 'en' : l;
  try { localStorage.setItem('lang', l); } catch { /* storage blocked */ }
  document.documentElement.lang = l;
}
export const t = (k: Key) => S[k][lang];
export const pick = (v: { en: string; el: string }) => v[lang];

/** Greek names from the feeds (GTFS stops, some OSM names) shown in Latin letters, title case. */
const GR: Record<string, string> = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };
export function latin(s: string) {
  if (!/[\u0370-\u03ff\u1f00-\u1fff]/.test(s)) return s;
  const plain = s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/ου/g, 'ou').replace(/αι/g, 'ai').replace(/ει/g, 'ei').replace(/οι/g, 'oi').replace(/μπ/g, 'b').replace(/ντ/g, 'nt').replace(/γγ/g, 'ng')
    .replace(/[α-ω]/g, (c) => GR[c] ?? c);
  return plain.replace(/(^|[\s\-(.'])(\p{L})/gu, (m) => m.toUpperCase());
}
