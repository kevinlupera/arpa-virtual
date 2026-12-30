import { beforeEach, expect, test } from "bun:test";
import {
  distanceToSegment,
  displacement,
  HarpState,
  midiToFrequency,
  pitchForLength,
  scaleNotes,
} from "../src/harp-state.ts";

let state: HarpState;
beforeEach(() => {
  state = new HarpState();
  state.size = { width: 1000, height: 600 };
});
const hang = (length: number) => {
  const s = state.hang({ x: 100, y: 300 }, { x: 100 + length, y: 300 });
  if (!s) throw new Error("sin cuerda");
  return s;
};

test("la escala tiene 24 notas y repite C, D, Eb, G, Ab", () => {
  expect(scaleNotes("reference")).toHaveLength(24);
  expect(scaleNotes("reference").slice(0, 6)).toEqual([36, 38, 39, 43, 44, 48]);
  expect(midiToFrequency(69)).toBe(440);
});

test("más larga es más grave, y se alcanzan las 24 notas", () => {
  expect(hang(750).note).toBe("C2");
  expect(hang(50).note).toBe("G6");
  const notes = new Set<string>();
  let last = Number.POSITIVE_INFINITY;
  for (let px = 50; px <= 750; px += 2) {
    const tuning = state.preview({ x: 0, y: 0 }, { x: px, y: 0 });
    if (!tuning) throw new Error("sin nota");
    expect(tuning.frequency).toBeLessThanOrEqual(last);
    last = tuning.frequency;
    notes.add(tuning.note);
  }
  expect(notes.size).toBe(24);
});

test("la nota depende del largo, no de la inclinación", () => {
  const flat = state.preview({ x: 100, y: 100 }, { x: 400, y: 100 });
  const tilted = state.preview({ x: 100, y: 100 }, { x: 280, y: 340 });
  expect(tilted?.note).toBe(flat?.note as string);
});

test("una cuerda demasiado corta no se cuelga", () => {
  expect(state.hang({ x: 100, y: 100 }, { x: 130, y: 100 })).toBeNull();
});

test("cambiar el tamaño mueve los extremos y conserva la nota", () => {
  const s = hang(400);
  const { note } = s;
  state.zoom = 0.5;
  const [a, b] = state.ends(s);
  expect(b.x - a.x).toBeCloseTo(200);
  expect(s.note).toBe(note);
  // Lo que se cuelga con otro tamaño queda justo donde se soltó.
  const [c] = state.ends(hang(300));
  expect(c.x).toBeCloseTo(100);
});

test("cambiar de escala reafina las cuerdas colgadas", () => {
  const s = hang(300);
  const before = s.frequency;
  state.setScale("major");
  expect(s.frequency).not.toBe(before);
  state.setScale("reference");
  expect(s.frequency).toBe(before);
});

test("limpiar se puede deshacer", () => {
  hang(300);
  hang(400);
  const removed = state.clear();
  expect(state.strings).toHaveLength(0);
  state.restore(removed);
  expect(state.strings).toHaveLength(2);
});

test("la distancia a la cuerda termina en sus extremos", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 10, y: 0 };
  expect(distanceToSegment({ x: 5, y: 3 }, a, b)).toBe(3);
  expect(distanceToSegment({ x: 13, y: 4 }, a, b)).toBe(5);
  expect(pitchForLength(5)).toBe(0);
});

test("la vibración se amortigua hasta detenerse", () => {
  const s = hang(400);
  state.pluck(s, 1, 0.5, 0);
  const peak = (from: number) => {
    let max = 0;
    for (let t = from; t < from + 200; t += 2) {
      state.step(t);
      max = Math.max(max, Math.abs(displacement(s, t)));
    }
    return max;
  };
  const early = peak(0);
  expect(early).toBeGreaterThan(10);
  expect(peak(1000)).toBeLessThan(early * 0.2);
  state.step(5000);
  expect(s.active).toBe(false);
});
