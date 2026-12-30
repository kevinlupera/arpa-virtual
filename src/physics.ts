/** Motor de interacción: estirar cuerdas con dos pellizcos y tocarlas. No toca el DOM ni el audio. */
import { distanceToSegment, type HarpState, type HarpString, type Point } from "./harp-state.ts";

export interface HandInput {
  id: string;
  /** Yemas activas, en píxeles del lienzo. */
  tips: (Point & { finger: number })[];
  /** Distancia pulgar–índice y tamaño de la palma, en fracción del ancho de la imagen. */
  pinch: Point & { distance: number; palm: number };
  /** Ratón o dedo en pantalla: la cuerda va del punto pulsado al actual, sin segunda mano. */
  solo?: boolean;
}

export interface InteractionConfig {
  pinchThreshold: number;
  removeMs: number;
  cooldownMs: number;
}

export const DEFAULT_CONFIG: InteractionConfig = {
  pinchThreshold: 0.045,
  removeMs: 900,
  cooldownMs: 120,
};

export type HarpEvent =
  | { type: "pinch"; hand: string }
  | { type: "release"; hand: string }
  | { type: "hang"; string: HarpString }
  | { type: "remove"; string: HarpString }
  | {
      type: "pluck";
      string: HarpString;
      /** Intensidad, 0–1. */
      velocity: number;
      /** Velocidad del dedo en píxeles por segundo. */
      speed: number;
      contact: number;
      /** Desplazamiento del dedo, para lanzar las partículas. */
      direction: Point;
      delayMs: number;
    };

export interface StretchView {
  a: Point;
  b: Point;
  /** null si aún es demasiado corta. */
  note: string | null;
}

export interface HoldView extends Point {
  progress: number;
  note: string;
}

/** El pellizco se suelta a mayor distancia de la que lo activa. */
const RELEASE_RATIO = 1.45;
/** Con la mano lejos de la cámara, el umbral se reduce en proporción a la palma. */
const PALM_RATIO = 0.3;
/** Un doble pellizco más breve que esto es un error de detección. */
const MIN_STRETCH_MS = 150;
/** Tras soltar, los dedos se abren: no deben tocar. */
const MUTE_AFTER_PINCH_MS = 180;
const MAX_FRAME_GAP_MS = 150;
const HAND_LOST_MS = 250;
/** Varios dedos de una misma mano no repiten la cuerda antes de este tiempo. */
const STRING_GAP_MS = 50;
/** En fracción del lado mayor del lienzo. */
const REARM_DISTANCE = 0.006;
const GRAB_DISTANCE = 0.018;
const MIN_SPEED = 0.05;
const FULL_SPEED = 2.5;

interface Track {
  id: string;
  solo: boolean;
  pinching: boolean;
  startedAt: number;
  start: Point;
  at: Point;
  /** Cuerda que se quitará si se mantiene el pellizco. */
  target: HarpString | null;
  /** Este pellizco ya cumplió su función: hay que abrir la mano antes de otro. */
  spent: boolean;
  mutedUntil: number;
  lastSeen: number;
  tips: Map<number, Point & { t: number }>;
}

/** Cruce del recorrido p→q con la cuerda a–b. t y u son fracciones de uno y otra. */
export function sweep(p: Point, q: Point, a: Point, b: Point): { t: number; u: number } | null {
  const rx = q.x - p.x;
  const ry = q.y - p.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const cross = rx * sy - ry * sx;
  if (cross === 0) return null;
  const t = ((a.x - p.x) * sy - (a.y - p.y) * sx) / cross;
  const u = ((a.x - p.x) * ry - (a.y - p.y) * rx) / cross;
  // El inicio es exclusivo: caer justo en la cuerda cuenta una sola vez.
  return t > 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

/** Velocidad (lados mayores de pantalla por segundo) a intensidad 0,12–1. */
export function speedToVelocity(speed: number): number {
  const n = Math.min(1, Math.max(0, (speed - MIN_SPEED) / (FULL_SPEED - MIN_SPEED)));
  return 0.12 + 0.88 * n ** 0.6;
}

export class InteractionEngine {
  config: InteractionConfig = { ...DEFAULT_CONFIG };
  private tracks = new Map<string, Track>();
  /** Cuerda que se está estirando entre dos manos. */
  private pair: { a: Track; b: Track; startedAt: number } | null = null;
  /** Último toque por par dedo/cuerda. armed vuelve a true al alejarse. */
  private pairs = new Map<string, { time: number; armed: boolean }>();

  private struck = new Map<number, number>();

  constructor(private readonly state: HarpState) {}

  reset(): void {
    this.tracks.clear();
    this.pairs.clear();
    this.struck.clear();
    this.pair = null;
  }

  update(hands: HandInput[], now: number): HarpEvent[] {
    const events: HarpEvent[] = [];
    for (const hand of hands) {
      const track = this.trackFor(hand, now);
      track.lastSeen = now;
      this.updatePinch(hand, track, now, events);
      if (track.pinching || now < track.mutedUntil) track.tips.clear();
      else this.updateTips(hand, track, now, events);
    }
    for (const track of this.tracks.values()) {
      if (now - track.lastSeen <= HAND_LOST_MS) continue;
      if (track.pinching) this.release(track, now, events);
      this.tracks.delete(track.id);
      for (const key of this.pairs.keys()) {
        if (key.startsWith(`${track.id}/`)) this.pairs.delete(key);
      }
    }
    this.updatePair(now, events);
    return events;
  }

  /** Cuerdas a medio estirar, para dibujarlas. */
  stretches(): StretchView[] {
    const views: StretchView[] = [];
    const add = (a: Point, b: Point) =>
      views.push({ a, b, note: this.state.preview(a, b)?.note ?? null });
    if (this.pair) add(this.pair.a.at, this.pair.b.at);
    for (const t of this.tracks.values()) {
      if (t.solo && t.pinching && !t.spent && !t.target) add(t.start, t.at);
    }
    return views;
  }

  /** Pellizcos mantenidos sobre una cuerda, que acabarán quitándola. */
  holds(now: number): HoldView[] {
    const views: HoldView[] = [];
    for (const t of this.tracks.values()) {
      const held = now - t.startedAt;
      if (!t.pinching || !t.target || t.spent || held < 150) continue;
      views.push({
        ...t.at,
        progress: Math.min(1, held / this.config.removeMs),
        note: t.target.note,
      });
    }
    return views;
  }

  private trackFor(hand: HandInput, now: number): Track {
    let track = this.tracks.get(hand.id);
    if (!track) {
      track = {
        id: hand.id,
        solo: hand.solo ?? false,
        pinching: false,
        startedAt: 0,
        start: { x: 0, y: 0 },
        at: { x: 0, y: 0 },
        target: null,
        spent: false,
        mutedUntil: 0,
        lastSeen: now,
        tips: new Map(),
      };
      this.tracks.set(hand.id, track);
    }
    return track;
  }

  private updatePinch(hand: HandInput, track: Track, now: number, events: HarpEvent[]): void {
    const { distance, palm } = hand.pinch;
    const threshold = Math.min(this.config.pinchThreshold, palm * PALM_RATIO);
    const closed = distance < (track.pinching ? threshold * RELEASE_RATIO : threshold);
    const at = { x: hand.pinch.x, y: hand.pinch.y };

    if (!closed) {
      if (track.pinching) this.release(track, now, events);
      return;
    }
    if (!track.pinching) {
      Object.assign(track, {
        pinching: true,
        startedAt: now,
        start: at,
        spent: false,
        target: this.state.nearest(at, GRAB_DISTANCE * this.state.unit),
      });
      events.push({ type: "pinch", hand: track.id });
    }
    track.at = at;
    if (!track.target || track.spent) return;
    const moved = Math.hypot(at.x - track.start.x, at.y - track.start.y);
    if (moved > GRAB_DISTANCE * 1.5 * this.state.unit) {
      track.target = null;
    } else if (now - track.startedAt >= this.config.removeMs) {
      this.state.remove(track.target.id);
      events.push({ type: "remove", string: track.target });
      track.target = null;
      track.spent = true;
    }
  }

  private release(track: Track, now: number, events: HarpEvent[]): void {
    events.push({ type: "release", hand: track.id });
    if (track.solo && !track.spent && !track.target) this.hang(track.start, track.at, events);
    track.pinching = false;
    track.target = null;
    track.mutedUntil = now + MUTE_AFTER_PINCH_MS;
  }

  private updatePair(now: number, events: HarpEvent[]): void {
    if (this.pair) {
      const { a, b, startedAt } = this.pair;
      if (a.pinching && b.pinching) return;
      // Basta con abrir una mano. Cada extremo queda donde se vio cerrado por última vez.
      if (now - startedAt >= MIN_STRETCH_MS) this.hang(a.at, b.at, events);
      a.spent = true;
      b.spent = true;
      this.pair = null;
      return;
    }
    const [a, b] = [...this.tracks.values()].filter((t) => t.pinching && !t.spent && !t.solo);
    if (!a || !b) return;
    a.target = null;
    b.target = null;
    this.pair = { a, b, startedAt: now };
  }

  private hang(a: Point, b: Point, events: HarpEvent[]): void {
    const string = this.state.hang(a, b);
    if (string) events.push({ type: "hang", string });
  }

  private updateTips(hand: HandInput, track: Track, now: number, events: HarpEvent[]): void {
    const { unit } = this.state;
    const seen = new Set<number>();
    for (const tip of hand.tips) {
      seen.add(tip.finger);
      const prev = track.tips.get(tip.finger);
      track.tips.set(tip.finger, { x: tip.x, y: tip.y, t: now });
      if (!prev) continue;
      const dt = now - prev.t;
      if (dt <= 0 || dt > MAX_FRAME_GAP_MS) continue;
      const direction = { x: tip.x - prev.x, y: tip.y - prev.y };
      const speed = (Math.hypot(direction.x, direction.y) / dt) * 1000;

      const hits: { t: number; u: number; string: HarpString }[] = [];
      for (const string of this.state.strings) {
        const ends = this.state.ends(string);
        const key = `${hand.id}/${tip.finger}/${string.id}`;
        const pair = this.pairs.get(key);
        if (pair && distanceToSegment(prev, ...ends) > REARM_DISTANCE * unit) pair.armed = true;
        const hit = sweep(prev, tip, ...ends);
        if (!hit) continue;
        if (pair && (!pair.armed || now - pair.time < this.config.cooldownMs)) continue;
        this.pairs.set(key, { time: now, armed: false });
        if (now - (this.struck.get(string.id) ?? Number.NEGATIVE_INFINITY) < STRING_GAP_MS)
          continue;
        this.struck.set(string.id, now);
        hits.push({ ...hit, string });
      }
      // Varias cuerdas en un mismo fotograma suenan en orden, como un glissando, no como un bloque.
      hits.sort((x, y) => x.t - y.t);
      const first = hits[0]?.t ?? 0;
      for (const { t, u, string } of hits) {
        events.push({
          type: "pluck",
          string,
          velocity: speedToVelocity(speed / unit),
          speed,
          contact: u,
          direction,
          delayMs: (t - first) * dt,
        });
      }
    }
    for (const finger of track.tips.keys()) if (!seen.has(finger)) track.tips.delete(finger);
  }
}
