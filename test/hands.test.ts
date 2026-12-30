import { expect, test } from "bun:test";
import { toCanvas, toHandInput } from "../src/hand-input.ts";
import type { Point } from "../src/harp-state.ts";
import { HandIdentity } from "../src/tracking.ts";

const at = (x: number, y = 0.5): Point[] => Array.from({ length: 21 }, () => ({ x, y }));

test("las manos conservan su identidad aunque cambie el orden", () => {
  const identity = new HandIdentity();
  const [left, right] = identity.assign([at(0.2), at(0.8)], 0);
  const swapped = identity.assign([at(0.75), at(0.25)], 33);
  expect(swapped[0]?.id).toBe(right?.id as string);
  expect(swapped[1]?.id).toBe(left?.id as string);
});

test("una mano que reaparece tarde es una mano nueva", () => {
  const identity = new HandIdentity();
  const before = identity.assign([at(0.2)], 0)[0]?.id;
  expect(identity.assign([at(0.2)], 1000)[0]?.id).not.toBe(before as string);
});

test("los puntos siguen a la imagen recortada para cubrir el lienzo", () => {
  const p = toCanvas({ x: 0.5, y: 0 }, { width: 640, height: 480 }, { width: 1600, height: 900 });
  expect(p.x).toBeCloseTo(800);
  expect(p.y).toBeCloseTo(-150);
});

test("un dedo doblado no rasguea", () => {
  const landmarks = at(0.5, 0.9);
  landmarks[6] = { x: 0.5, y: 0.5 };
  landmarks[8] = { x: 0.5, y: 0.3 };
  const size = { width: 1000, height: 1000 };
  const tips = () => toHandInput({ id: "a", landmarks }, size, size, "index").tips.length;
  expect(tips()).toBe(1);
  landmarks[8] = { x: 0.5, y: 0.7 };
  expect(tips()).toBe(0);
});
