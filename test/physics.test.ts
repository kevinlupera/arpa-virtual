import { beforeEach, expect, test } from "bun:test";
import { HarpState } from "../src/harp-state.ts";
import {
  type HandInput,
  type HarpEvent,
  InteractionEngine,
  speedToVelocity,
  sweep,
} from "../src/physics.ts";

let state: HarpState;
let engine: InteractionEngine;
beforeEach(() => {
  state = new HarpState();
  state.size = { width: 1000, height: 1000 };
  engine = new InteractionEngine(state);
});

const hand = (id: string, x: number, y: number, closed = false, palm = 0.2): HandInput => ({
  id,
  tips: [{ finger: 8, x, y }],
  pinch: { x, y, distance: closed ? 0.01 : 0.2, palm },
});
const finger = (x: number, y = 500) => [hand("a", x, y)];
/** Un fotograma cada 33 ms, como una cámara de 30 FPS. */
function play(frames: HandInput[][], start = 1000): HarpEvent[] {
  return frames.flatMap((f, i) => engine.update(f, start + i * 33));
}
const repeat = <T>(n: number, f: T): T[] => Array.from({ length: n }, () => f);
const types = (events: HarpEvent[]) => events.map((e) => e.type);
const plucks = (events: HarpEvent[]) => events.filter((e) => e.type === "pluck");
const vertical = (x: number) => state.hang({ x, y: 200 }, { x, y: 800 });
/** Dos manos que pellizcan juntas y se separan. */
const stretch = (n = 10) =>
  Array.from({ length: n }, (_, i) => [
    hand("a", 490 - i * 20, 500, true),
    hand("b", 510 + i * 20, 500, true),
  ]);

test("sweep encuentra el contacto en cuerdas inclinadas y respeta los extremos", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 100, y: 100 };
  expect(sweep({ x: 0, y: 50 }, { x: 100, y: 50 }, a, b)).toEqual({ t: 0.5, u: 0.5 });
  expect(sweep({ x: 0, y: 150 }, { x: 200, y: 150 }, a, b)).toBeNull();
  // Caer justo en la cuerda y seguir es un solo cruce.
  expect(sweep({ x: 0, y: 50 }, { x: 50, y: 50 }, a, b)).not.toBeNull();
  expect(sweep({ x: 50, y: 50 }, { x: 90, y: 50 }, a, b)).toBeNull();
});

test("dos pellizcos que se separan estiran una cuerda y al soltar queda colgada", () => {
  play(stretch());
  const view = engine.stretches()[0];
  expect(view?.note).toBeTruthy();
  const events = engine.update([hand("a", 300, 500), hand("b", 700, 500, true)], 1330);
  expect(types(events)).toEqual(["release", "hang"]);
  const [a, b] = state.ends(state.strings[0] as never);
  expect(a.x).toBeCloseTo(310);
  expect(b.x).toBeCloseTo(700);
  expect(state.strings[0]?.note).toBe(state.preview(a, b)?.note as string);
});

test("una mano que sigue cerrada no empieza otra cuerda hasta abrirse", () => {
  play(stretch());
  play([[hand("a", 300, 500), hand("b", 700, 500, true)]], 1330);
  play(repeat(8, [hand("a", 300, 300, true), hand("b", 700, 500, true)]), 1363);
  expect(engine.stretches()).toHaveLength(0);
  play([[hand("a", 300, 300, true), hand("b", 700, 500)]], 1700);
  play(repeat(3, [hand("a", 300, 300, true), hand("b", 700, 500, true)]), 1733);
  expect(engine.stretches()).toHaveLength(1);
  expect(state.strings).toHaveLength(1);
});

test("un solo pellizco no crea cuerdas", () => {
  play([...repeat(10, [hand("a", 300, 500, true)]), [hand("a", 300, 500)]]);
  expect(state.strings).toHaveLength(0);
});

test("perder de vista una mano al estirar deja la cuerda colgada", () => {
  play(stretch());
  play(repeat(10, [hand("b", 700, 500, true)]), 1330);
  expect(state.strings).toHaveLength(1);
});

test("con el ratón, arrastrar estira y un clic no hace nada", () => {
  const mouse = (x: number, closed: boolean) => [{ ...hand("m", x, 500, closed), solo: true }];
  play([mouse(200, true), mouse(400, true), mouse(600, true), mouse(600, false)]);
  expect(state.strings).toHaveLength(1);
  play([mouse(100, true), mouse(100, false)], 3000);
  expect(state.strings).toHaveLength(1);
});

test("con la mano lejos, dedos separados no cuentan como pellizco", () => {
  const far = hand("a", 300, 500, false, 0.08);
  far.pinch.distance = 0.04;
  expect(play(repeat(5, [far]))).toEqual([]);
});

test("un pellizco largo sobre una cuerda la quita; uno corto, no", () => {
  vertical(500);
  play([...repeat(12, [hand("a", 505, 500, true)]), [hand("a", 505, 500)]]);
  expect(state.strings).toHaveLength(1);
  const events = play([...repeat(32, [hand("a", 505, 500, true)]), [hand("a", 505, 500)]], 5000);
  expect(types(events)).toEqual(["pinch", "remove", "release"]);
  expect(state.strings).toHaveLength(0);
});

test("un movimiento rápido no se salta cuerdas y suenan en orden", () => {
  for (const x of [300, 400, 500, 600]) vertical(x);
  const events = plucks(play([finger(800), finger(100)]));
  const ids = events.map((e) => (e.type === "pluck" ? state.ends(e.string)[0].x : 0));
  expect(ids.map(Math.round)).toEqual([600, 500, 400, 300]);
  const delays = events.map((e) => (e.type === "pluck" ? e.delayMs : -1));
  expect(delays[0]).toBe(0);
  expect(delays[3]).toBeGreaterThan(delays[2] as number);
  expect(delays[3]).toBeLessThan(33);
});

test("el evento lleva la velocidad del dedo en px/s", () => {
  vertical(500);
  const [event] = plucks(play([finger(450), finger(550)]));
  expect(event?.type === "pluck" && event.speed).toBeCloseTo(100 / 0.033, 0);
});

test("varios dedos a la vez puntean la cuerda una sola vez", () => {
  vertical(500);
  const all = (x: number): HandInput[] => [
    { ...hand("a", x, 500), tips: [8, 12, 16].map((f) => ({ finger: f, x, y: 400 + f * 10 })) },
  ];
  expect(plucks(play([all(450), all(550)]))).toHaveLength(1);
});

test("un dedo que tiembla sobre la cuerda suena una sola vez", () => {
  vertical(500);
  const jitter = Array.from({ length: 30 }, (_, i) => finger(i % 2 ? 502 : 498));
  expect(plucks(play([finger(400), ...jitter]))).toHaveLength(1);
});

test("cooldown: ida y vuelta inmediata suena una vez, y otra al pasar 120 ms", () => {
  vertical(500);
  expect(plucks(play([finger(400), finger(600), finger(400)]))).toHaveLength(1);
  expect(plucks(play([finger(400), finger(600)], 3000))).toHaveLength(1);
});

test("perder la mano no crea un cruce falso al reaparecer", () => {
  vertical(500);
  engine.update(finger(200), 1000);
  engine.update([], 1033);
  expect(engine.update(finger(800), 1240)).toEqual([]);
});

test("no toca cuerdas mientras pellizca ni justo al soltar", () => {
  vertical(500);
  const events = play([
    ...repeat(3, [hand("a", 300, 500, true)]),
    [hand("a", 700, 500, true)],
    finger(400),
    finger(600),
  ]);
  expect(plucks(events)).toEqual([]);
});

test("más velocidad da más intensidad", () => {
  expect(speedToVelocity(0)).toBeCloseTo(0.12);
  expect(speedToVelocity(1)).toBeGreaterThan(speedToVelocity(0.3));
  expect(speedToVelocity(9)).toBe(1);
});
