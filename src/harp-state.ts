/** Estado del arpa: cuerdas suspendidas entre dos puntos, escalas y afinación. */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface HarpString {
  id: number;
  /** Extremos en fracción del lienzo, con el arpa a tamaño completo. */
  a: Point;
  b: Point;
  /** Altura tonal, de 0 (la más larga y grave) a 1 (la más corta y aguda). */
  pitch: number;
  frequency: number;
  note: string;
  /** Amplitud inicial de la vibración visual, en píxeles. */
  amplitude: number;
  phase: number;
  velocity: number;
  /** true mientras la cuerda vibra. */
  active: boolean;
  lastPluckTime: number;
  /** Punto de contacto a lo largo de la cuerda, de 0 a 1. */
  contact: number;
}

export type ScaleId = "reference" | "pentatonic" | "major";

export const SCALES: Record<ScaleId, number[]> = {
  reference: [0, 2, 3, 7, 8], // C, D, Eb, G, Ab
  pentatonic: [0, 2, 4, 7, 9],
  major: [0, 2, 4, 5, 7, 9, 11],
};

const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const LOW_MIDI = 36; // C2
export const NOTE_COUNT = 24;
export const MAX_STRINGS = 40;
/** Largo de la cuerda más aguda y de la más grave, en fracción del lado mayor del lienzo. */
export const MIN_LENGTH = 0.05;
export const MAX_LENGTH = 0.75;
/** Constante de amortiguamiento visual (1/s). */
export const VISUAL_DECAY = 2.6;

export const midiToFrequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
export const midiToName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

/** Las 24 notas de la escala, de grave a aguda. */
export function scaleNotes(scale: ScaleId): number[] {
  const steps = SCALES[scale];
  return Array.from(
    { length: NOTE_COUNT },
    (_, i) => LOW_MIDI + 12 * Math.floor(i / steps.length) + (steps[i % steps.length] as number),
  );
}

export function noteAt(pitch: number, scale: ScaleId): { frequency: number; note: string } {
  const midi = scaleNotes(scale)[Math.round(pitch * (NOTE_COUNT - 1))] as number;
  return { frequency: midiToFrequency(midi), note: midiToName(midi) };
}

/** Más larga, más grave. La raíz reparte las notas agudas, que si no quedarían muy apretadas. */
export function pitchForLength(length: number): number {
  const low = Math.sqrt(MAX_LENGTH);
  const high = Math.sqrt(MIN_LENGTH);
  return Math.min(1, Math.max(0, (low - Math.sqrt(length)) / (low - high)));
}

export class HarpState {
  strings: HarpString[] = [];
  scale: ScaleId = "reference";
  /** Tamaño del lienzo en píxeles. */
  size: Size = { width: 1, height: 1 };
  /** Tamaño del conjunto respecto a como se construyó, desde el centro. */
  zoom = 1;
  private nextId = 1;

  /** Unidad de medida común a ambos ejes. */
  get unit(): number {
    return Math.max(this.size.width, this.size.height);
  }

  private toCanvas(p: Point): Point {
    return {
      x: (0.5 + (p.x - 0.5) * this.zoom) * this.size.width,
      y: (0.5 + (p.y - 0.5) * this.zoom) * this.size.height,
    };
  }

  private fromCanvas(p: Point): Point {
    return {
      x: 0.5 + (p.x / this.size.width - 0.5) / this.zoom,
      y: 0.5 + (p.y / this.size.height - 0.5) / this.zoom,
    };
  }

  /** Extremos de la cuerda en píxeles del lienzo. */
  ends(s: HarpString): [Point, Point] {
    return [this.toCanvas(s.a), this.toCanvas(s.b)];
  }

  /** Nota que tendría una cuerda entre dos puntos del lienzo, o null si es demasiado corta. */
  preview(a: Point, b: Point): { frequency: number; note: string; pitch: number } | null {
    const length = Math.hypot(b.x - a.x, b.y - a.y) / this.unit;
    if (length < MIN_LENGTH || this.strings.length >= MAX_STRINGS) return null;
    const pitch = pitchForLength(length);
    return { ...noteAt(pitch, this.scale), pitch };
  }

  hang(a: Point, b: Point): HarpString | null {
    const tuning = this.preview(a, b);
    if (!tuning) return null;
    const string: HarpString = {
      id: this.nextId++,
      a: this.fromCanvas(a),
      b: this.fromCanvas(b),
      ...tuning,
      amplitude: 0,
      phase: 0,
      velocity: 0,
      active: false,
      lastPluckTime: Number.NEGATIVE_INFINITY,
      contact: 0.5,
    };
    this.strings.push(string);
    return string;
  }

  /** Cuerda más cercana a un punto del lienzo, a no más de maxDistance píxeles. */
  nearest(p: Point, maxDistance: number): HarpString | null {
    let best: HarpString | null = null;
    let bestDistance = maxDistance;
    for (const s of this.strings) {
      const d = distanceToSegment(p, ...this.ends(s));
      if (d <= bestDistance) {
        best = s;
        bestDistance = d;
      }
    }
    return best;
  }

  remove(id: number): void {
    this.strings = this.strings.filter((s) => s.id !== id);
  }

  /** Vacía el arpa y devuelve las cuerdas quitadas, para poder deshacer. */
  clear(): HarpString[] {
    const removed = this.strings;
    this.strings = [];
    return removed;
  }

  restore(strings: HarpString[]): void {
    this.strings = [...this.strings, ...strings].slice(0, MAX_STRINGS);
  }

  setScale(scale: ScaleId): void {
    this.scale = scale;
    for (const s of this.strings) Object.assign(s, noteAt(s.pitch, scale));
  }

  /** velocity va de 0 a 1; time en milisegundos. */
  pluck(string: HarpString, velocity: number, contact: number, time: number): void {
    string.velocity = velocity;
    string.amplitude = 4 + 13 * velocity;
    string.contact = contact;
    string.phase = 0;
    string.lastPluckTime = time;
    string.active = true;
  }

  /** Avanza la fase de las cuerdas activas y apaga las que ya no se ven vibrar. */
  step(time: number): void {
    for (const s of this.strings) {
      if (!s.active) continue;
      const t = Math.max(0, (time - s.lastPluckTime) / 1000);
      s.phase = 2 * Math.PI * visualFrequency(s.frequency) * t;
      if (s.amplitude * Math.exp(-VISUAL_DECAY * t) < 0.2) s.active = false;
    }
  }
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const u = Math.min(1, Math.max(0, t));
  return Math.hypot(p.x - a.x - dx * u, p.y - a.y - dy * u);
}

/** Frecuencia visible: las reales son demasiado rápidas para la pantalla. */
export const visualFrequency = (frequency: number) => 7 + 2 * Math.log2(frequency / 65);

/** A · exp(−decay·t) · sin(2π·f_vis·t), en píxeles. */
export function displacement(s: HarpString, time: number): number {
  if (!s.active) return 0;
  const t = Math.max(0, (time - s.lastPluckTime) / 1000);
  return s.amplitude * Math.exp(-VISUAL_DECAY * t) * Math.sin(s.phase);
}
