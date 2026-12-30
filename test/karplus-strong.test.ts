import { expect, test } from "bun:test";
import { midiToFrequency } from "../src/harp-state.ts";
import { KarplusSynth } from "../src/karplus-strong.ts";

const RATE = 48000;

function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const params = (frequency: number, extra = {}) => ({
  id: 1,
  frequency,
  velocity: 1,
  damping: 0.996,
  brightness: 0.5,
  pan: 0,
  delaySamples: 0,
  ...extra,
});

function render(synth: KarplusSynth, seconds: number): Float32Array {
  const out = new Float32Array(Math.ceil((seconds * RATE) / 128) * 128);
  for (let i = 0; i < out.length; i += 128) {
    synth.render(out.subarray(i, i + 128), new Float32Array(128));
  }
  return out;
}

/** Frecuencia por ajuste de fase del fundamental entre dos ventanas. */
function measure(signal: Float32Array, expected: number): number {
  const size = 8192;
  const hop = 2400;
  const phase = (start: number) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
      const a = (2 * Math.PI * expected * i) / RATE;
      const v = (signal[start + i] as number) * w;
      re += v * Math.cos(a);
      im -= v * Math.sin(a);
    }
    return Math.atan2(im, re);
  };
  const advance = (2 * Math.PI * expected * hop) / RATE;
  let error = phase(4800 + hop) - phase(4800) - advance;
  error -= 2 * Math.PI * Math.round(error / (2 * Math.PI));
  return expected + (error * RATE) / (2 * Math.PI * hop);
}

const rms = (s: Float32Array) => Math.sqrt(s.reduce((sum, v) => sum + v * v, 0) / s.length);

test("todo el registro queda afinado a menos de 3 cents", () => {
  for (let midi = 36; midi <= 91; midi++) {
    const f = midiToFrequency(midi);
    const synth = new KarplusSynth(RATE, 1, seeded(midi + 1));
    synth.pluck(params(f));
    const cents = 1200 * Math.log2(measure(render(synth, 0.4), f) / f);
    expect(Math.abs(cents)).toBeLessThan(3);
  }
});

test("el sonido decae, calla y libera la voz", () => {
  const synth = new KarplusSynth(RATE, 4, seeded());
  synth.pluck(params(261.6));
  const start = rms(render(synth, 0.2));
  render(synth, 1.5);
  expect(rms(render(synth, 0.2))).toBeLessThan(start * 0.3);
  render(synth, 15);
  expect(synth.activeVoices).toBe(0);
});

test("la voz retrasada empieza en la muestra exacta", () => {
  const synth = new KarplusSynth(RATE, 1, seeded());
  synth.pluck(params(440, { delaySamples: 300 }));
  const out = render(synth, 0.05);
  expect(out.findIndex((v) => v !== 0)).toBe(300);
});

test("más velocidad suena más fuerte", () => {
  const level = (velocity: number) => {
    const synth = new KarplusSynth(RATE, 1, seeded());
    synth.pluck(params(440, { velocity }));
    return rms(render(synth, 0.1));
  };
  expect(level(1)).toBeGreaterThan(level(0.2) * 3);
});

test("la misma cuerda reutiliza su voz y la polifonía no se desborda", () => {
  const synth = new KarplusSynth(RATE, 4, seeded());
  for (let i = 0; i < 3; i++) synth.pluck(params(440));
  expect(synth.activeVoices).toBe(1);
  for (let id = 2; id < 20; id++) synth.pluck(params(440, { id }));
  expect(synth.activeVoices).toBe(4);
  expect(render(synth, 0.5).every(Number.isFinite)).toBe(true);
});
