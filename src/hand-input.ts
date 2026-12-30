/** Traduce los puntos de MediaPipe a la entrada del motor, en píxeles del lienzo. */
import type { Point, Size } from "./harp-state.ts";
import type { HandInput } from "./physics.ts";
import type { TrackedHand } from "./tracking.ts";

export type FingerMode = "index" | "two" | "all";

const FINGERS: Record<FingerMode, number[]> = {
  index: [8],
  two: [8, 12],
  all: [4, 8, 12, 16, 20],
};

/** La imagen cubre el lienzo sin deformarse (como object-fit: cover). */
export function coverRect(source: Size, target: Size) {
  const scale = Math.max(target.width / source.width, target.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  return { x: (target.width - width) / 2, y: (target.height - height) / 2, width, height };
}

export function toCanvas(p: Point, video: Size, canvas: Size): Point {
  const r = coverRect(video, canvas);
  return { x: r.x + p.x * r.width, y: r.y + p.y * r.height };
}

export function toHandInput(
  hand: TrackedHand,
  video: Size,
  canvas: Size,
  mode: FingerMode,
): HandInput {
  const at = (i: number) => hand.landmarks[i] as Point;
  // Distancias en fracción del ancho de la imagen, sin deformar el eje vertical.
  const aspect = video.height / video.width;
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, (a.y - b.y) * aspect);
  const wrist = at(0);
  // Un dedo doblado no rasguea: su yema queda más cerca de la muñeca que su nudillo medio.
  const extended = (tip: number) =>
    tip === 4 || distance(at(tip), wrist) > distance(at(tip - 2), wrist);

  const middle = { x: (at(4).x + at(8).x) / 2, y: (at(4).y + at(8).y) / 2 };
  return {
    id: hand.id,
    tips: FINGERS[mode]
      .filter(extended)
      .map((finger) => ({ finger, ...toCanvas(at(finger), video, canvas) })),
    pinch: {
      ...toCanvas(middle, video, canvas),
      distance: distance(at(4), at(8)),
      palm: distance(wrist, at(9)),
    },
  };
}
