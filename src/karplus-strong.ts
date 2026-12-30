/** Núcleo Karplus-Strong, sin dependencias del navegador para poder probarlo. */

export interface PluckParams {
  id: number;
  frequency: number;
  /** 0–1 */
  velocity: number;
  /** Pérdida por vuelta del bucle, p. ej. 0.992–0.997. */
  damping: number;
  /** Brillo del ataque, 0–1. */
  brightness: number;
  /** −1 izquierda, 1 derecha. */
  pan: number;
  delaySamples: number;
}

const MIN_FREQUENCY = 60;
const SILENCE = 1e-4;

export class KarplusVoice {
  id = -1;
  active = false;
  age = 0;
  private readonly storage: Float32Array;
  private buffer: Float32Array;
  private idx = 0;
  private damping = 0.996;
  private apCoefficient = 0;
  private apIn = 0;
  private apOut = 0;
  private wait = 0;
  private pending: PluckParams | null = null;
  private left = 0.7;
  private right = 0.7;

  constructor(
    private readonly sampleRate: number,
    private readonly random: () => number = Math.random,
  ) {
    this.storage = new Float32Array(Math.ceil(sampleRate / MIN_FREQUENCY) + 2);
    this.buffer = this.storage.subarray(0, 2);
  }

  pluck(params: PluckParams): void {
    this.id = params.id;
    this.age = 0;
    this.wait = Math.max(0, Math.round(params.delaySamples));
    this.pending = params;
    this.active = true;
  }

  private excite(p: PluckParams): void {
    // El promedio de dos muestras retrasa N − 0,5; el pasa-todo aporta el resto fraccionario.
    // Redondear N, sin más, desafinaría las notas agudas.
    const period = this.sampleRate / Math.max(MIN_FREQUENCY, p.frequency);
    const n = Math.floor(period + 0.4);
    const fraction = period - n + 0.5;
    const retune = n !== this.buffer.length;
    if (retune) {
      this.buffer = this.storage.subarray(0, n);
      this.idx = 0;
    }
    const keep = retune ? 0 : 0.5;
    if (retune) {
      this.buffer.fill(0);
      this.apIn = 0;
      this.apOut = 0;
    }
    this.apCoefficient = (1 - fraction) / (1 + fraction);
    this.damping = p.damping;

    // Ruido blanco filtrado: un toque fuerte suena más brillante.
    const cutoff = Math.min(1, 0.08 + 0.92 * p.brightness ** 1.5 * (0.45 + 0.55 * p.velocity));
    const noise = new Float32Array(n);
    let low = 0;
    let mean = 0;
    for (let i = 0; i < n; i++) {
      low += cutoff * (this.random() * 2 - 1 - low);
      noise[i] = low;
      mean += low / n;
    }
    let energy = 0;
    for (let i = 0; i < n; i++) energy += ((noise[i] as number) - mean) ** 2;
    const gain = (0.32 * p.velocity) / Math.sqrt(energy / n || 1);
    for (let i = 0; i < n; i++) {
      this.buffer[i] = (this.buffer[i] as number) * keep + ((noise[i] as number) - mean) * gain;
    }
    const angle = ((p.pan + 1) * Math.PI) / 4;
    this.left = Math.cos(angle);
    this.right = Math.sin(angle);
  }

  /** Suma la voz en los canales dados y se libera sola al llegar al silencio. */
  render(left: Float32Array, right: Float32Array): void {
    let peak = 0;
    for (let i = 0; i < left.length; i++) {
      if (this.pending) {
        if (this.wait > 0) {
          this.wait--;
          peak = 1;
          if (this.buffer.length <= 2) continue;
        } else {
          this.excite(this.pending);
          this.pending = null;
        }
      }
      const buffer = this.buffer;
      const current = buffer[this.idx] as number;
      const next = buffer[this.idx + 1 === buffer.length ? 0 : this.idx + 1] as number;
      const filtered = this.damping * 0.5 * (current + next);
      const tuned = this.apCoefficient * (filtered - this.apOut) + this.apIn;
      this.apIn = filtered;
      this.apOut = tuned;
      buffer[this.idx] = tuned;
      this.idx = this.idx + 1 === buffer.length ? 0 : this.idx + 1;
      left[i] = (left[i] as number) + current * this.left;
      right[i] = (right[i] as number) + current * this.right;
      const level = Math.abs(current);
      if (level > peak) peak = level;
    }
    this.age += left.length;
    this.quietBlocks = peak < SILENCE ? this.quietBlocks + 1 : 0;
    // Varios bloques seguidos: un período grave dura más que un bloque de 128 muestras.
    if (this.quietBlocks > 8) {
      this.active = false;
      this.quietBlocks = 0;
    }
  }
  private quietBlocks = 0;
}

export class KarplusSynth {
  readonly voices: KarplusVoice[];

  constructor(sampleRate: number, polyphony = 32, random?: () => number) {
    this.voices = Array.from({ length: polyphony }, () => new KarplusVoice(sampleRate, random));
  }

  /** Reutiliza la voz de la misma cuerda, una libre, o la más antigua. */
  pluck(params: PluckParams): void {
    const voice =
      this.voices.find((v) => v.active && v.id === params.id) ??
      this.voices.find((v) => !v.active) ??
      this.voices.reduce((a, b) => (b.age > a.age ? b : a));
    voice.pluck(params);
  }

  render(left: Float32Array, right: Float32Array): void {
    for (const voice of this.voices) if (voice.active) voice.render(left, right);
  }

  get activeVoices(): number {
    return this.voices.reduce((n, v) => n + (v.active ? 1 : 0), 0);
  }
}
