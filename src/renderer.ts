/** Dibujo del arpa en Canvas 2D: cuerdas, partículas y esqueleto de las manos. */
import { coverRect } from "./hand-input.ts";
import { displacement, type HarpState, type HarpString, type Point } from "./harp-state.ts";
import type { HoldView, StretchView } from "./physics.ts";

const BONES = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [5, 9, 10, 11, 12],
  [9, 13, 14, 15, 16],
  [13, 17, 18, 19, 20],
  [0, 17],
];

const GROUND = "#1a1718";
const INK = "#f6f1ea";
const RED = "#ff6a5c";
const FLASH_MS = 320;
const MAX_PARTICLES = 360;

/** Como en un arpa de concierto, los Do van en rojo para orientarse. */
const stringColor = (note: string) => (note.startsWith("C") ? RED : INK);

export interface Scene {
  state: HarpState;
  stretches: StretchView[];
  holds: HoldView[];
  /** Todo en píxeles del lienzo. */
  tips: Point[];
  hands: Point[][];
  video: HTMLVideoElement | null;
  labels: boolean;
}

interface Particle extends Point {
  vx: number;
  vy: number;
  born: number;
  life: number;
  size: number;
  color: string;
}

export class Renderer {
  width = 1;
  height = 1;
  private readonly ctx: CanvasRenderingContext2D;
  private last: { scene: Scene; now: number } | null = null;
  private particles: Particle[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  private resize(): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(1, this.canvas.clientWidth);
    this.height = Math.max(1, this.canvas.clientHeight);
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Cambiar de tamaño borra el lienzo: se redibuja ya para que no parpadee en negro.
    if (this.last) this.draw(this.last.scene, this.last.now);
  }

  /** Suelta partículas desde el punto de contacto, en la dirección del dedo. */
  burst(at: Point, direction: Point, velocity: number, note: string, now: number): void {
    const count = Math.round(6 + 16 * velocity);
    const heading = Math.atan2(direction.y, direction.x);
    for (let i = 0; i < count; i++) {
      const angle = heading + (Math.random() - 0.5) * 2.4;
      const speed = (40 + 260 * velocity) * (0.3 + 0.7 * Math.random());
      this.particles.push({
        ...at,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        born: now,
        life: 400 + 500 * Math.random(),
        size: 1 + 1.6 * Math.random(),
        color: stringColor(note),
      });
    }
    this.particles.splice(0, this.particles.length - MAX_PARTICLES);
  }

  draw(scene: Scene, now: number): void {
    const { ctx, width, height } = this;
    this.last = { scene, now };
    ctx.fillStyle = GROUND;
    ctx.fillRect(0, 0, width, height);
    if (scene.video) this.drawVideo(scene.video);
    for (const hand of scene.hands) this.drawHand(hand);
    for (const s of scene.state.strings) this.drawString(s, scene, now);
    for (const s of scene.stretches) this.drawStretch(s);
    for (const h of scene.holds) this.drawHold(h);
    this.drawParticles(now);
    ctx.fillStyle = INK;
    for (const tip of scene.tips) this.dot(tip, 4.5);
  }

  private dot(p: Point, radius: number): void {
    this.ctx.beginPath();
    this.ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    this.ctx.fill();
  }

  private drawVideo(video: HTMLVideoElement): void {
    if (video.readyState < 2) return;
    const { ctx, width, height } = this;
    const r = coverRect({ width: video.videoWidth, height: video.videoHeight }, { width, height });
    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, r.x, r.y, r.width, r.height);
    ctx.restore();
    // En gris y oscurecida: la imagen acompaña y las cuerdas destacan.
    ctx.globalCompositeOperation = "saturation";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "rgb(26 23 24 / 0.62)";
    ctx.fillRect(0, 0, width, height);
  }

  /** Traza la línea actual con un halo. Varias pasadas cuestan mucho menos que shadowBlur. */
  private glow(color: string, width: number, strength: number): void {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const [extra, alpha] of [
      [13, 0.07],
      [6, 0.16],
      [0, 1],
    ] as const) {
      ctx.globalAlpha = extra === 0 ? 1 : alpha * strength;
      ctx.lineWidth = width + extra;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private drawString(s: HarpString, scene: Scene, now: number): void {
    const { ctx } = this;
    const [a, b] = scene.state.ends(s);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const offset = displacement(s, now);
    const color = stringColor(s.note);

    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    if (s.active) {
      const segments = 24;
      for (let i = 1; i <= segments; i++) {
        const u = i / segments;
        // Onda estacionaria: fundamental más un poco del segundo armónico.
        const wave = offset * (Math.sin(Math.PI * u) + 0.25 * Math.sin(2 * Math.PI * u));
        ctx.lineTo(a.x + dx * u - (dy / length) * wave, a.y + dy * u + (dx / length) * wave);
      }
    } else {
      ctx.lineTo(b.x, b.y);
    }
    const age = now - s.lastPluckTime;
    const flash = age >= 0 && age < FLASH_MS ? 1 - age / FLASH_MS : 0;
    // Las graves son algo más gruesas.
    this.glow(color, 2.6 - 1.2 * s.pitch, 1 + 2 * flash);
    ctx.fillStyle = color;
    this.dot(a, 2.6);
    this.dot(b, 2.6);

    if (flash > 0) {
      ctx.globalAlpha = flash;
      const at = { x: a.x + dx * s.contact, y: a.y + dy * s.contact };
      const radius = 10 + 26 * s.velocity;
      const g = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
      g.addColorStop(0, INK);
      g.addColorStop(0.25, color);
      g.addColorStop(1, `${color}00`);
      ctx.fillStyle = g;
      this.dot(at, radius);
      ctx.globalAlpha = 1;
    }
    if (scene.labels) {
      const top = a.y < b.y ? a : b;
      ctx.globalAlpha = 0.6 + 0.4 * flash;
      this.label(s.note, top.x, top.y - 13, 12);
      ctx.globalAlpha = 1;
    }
  }

  private drawStretch(s: StretchView): void {
    const { ctx } = this;
    const color = s.note ? stringColor(s.note) : INK;
    ctx.beginPath();
    ctx.moveTo(s.a.x, s.a.y);
    ctx.lineTo(s.b.x, s.b.y);
    if (s.note) this.glow(color, 2.5, 2);
    else {
      ctx.setLineDash([3, 6]);
      this.glow(color, 1, 0);
      ctx.setLineDash([]);
    }
    ctx.fillStyle = color;
    this.dot(s.a, 6);
    this.dot(s.b, 6);
    if (!s.note) return;
    // La etiqueta se aparta en perpendicular para no quedar sobre la línea.
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const length = Math.hypot(dx, dy) || 1;
    const side = dx >= 0 ? -1 : 1;
    this.label(
      s.note,
      (s.a.x + s.b.x) / 2 - (dy / length) * 30 * side,
      (s.a.y + s.b.y) / 2 + (dx / length) * 30 * side,
      26,
    );
  }

  private drawHold(h: HoldView): void {
    const { ctx } = this;
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = RED;
    ctx.beginPath();
    ctx.arc(h.x, h.y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * h.progress);
    ctx.stroke();
    this.label(`Quitar ${h.note}`, h.x, h.y - 38, 15);
  }

  private label(text: string, x: number, y: number, size: number): void {
    const { ctx } = this;
    ctx.font = `500 ${size}px Figtree, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgb(26 23 24 / 0.75)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = INK;
    ctx.fillText(text, x, y);
  }

  private drawParticles(now: number): void {
    const { ctx } = this;
    this.particles = this.particles.filter((p) => now - p.born < p.life);
    for (const p of this.particles) {
      const t = Math.max(0, now - p.born) / 1000;
      const drag = (1 - Math.exp(-3 * t)) / 3;
      ctx.globalAlpha = 1 - (t * 1000) / p.life;
      ctx.fillStyle = p.color;
      this.dot({ x: p.x + p.vx * drag, y: p.y + p.vy * drag + 110 * t * t }, p.size);
    }
    ctx.globalAlpha = 1;
  }

  private drawHand(hand: Point[]): void {
    const { ctx } = this;
    ctx.strokeStyle = "rgb(246 241 234 / 0.45)";
    ctx.lineWidth = 1.5;
    for (const chain of BONES) {
      ctx.beginPath();
      for (const i of chain) {
        const p = hand[i] as Point;
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
    ctx.fillStyle = INK;
    for (const p of hand) this.dot(p, 2);
  }
}
