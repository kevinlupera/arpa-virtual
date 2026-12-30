/** Cámara y MediaPipe HandLandmarker. Entrega manos con identidad estable entre fotogramas. */
import { HandLandmarker } from "@mediapipe/tasks-vision";
import type { Point } from "./harp-state.ts";

export interface TrackedHand {
  id: string;
  /** 21 puntos normalizados a la imagen de la cámara, ya en espejo. */
  landmarks: Point[];
}

export interface TrackingAssets {
  loader: string;
  wasm: string;
  model: string;
  /** Bytes esperados, para mostrar el progreso real de la descarga. */
  bytes: { wasm: number; model: number };
}

const MATCH_DISTANCE = 0.25;
const FORGET_MS = 250;
const MAX_FRAME_WIDTH = 960;

/** Empareja cada mano con la más cercana del fotograma anterior: la lateralidad de MediaPipe a veces salta. */
export class HandIdentity {
  private known: { id: string; wrist: Point; seen: number }[] = [];
  private next = 1;

  assign(hands: Point[][], now: number): TrackedHand[] {
    this.known = this.known.filter((k) => now - k.seen <= FORGET_MS);
    const pairs = hands.flatMap((landmarks, hand) =>
      this.known.map((known) => {
        const wrist = landmarks[0] as Point;
        return { hand, known, d: Math.hypot(wrist.x - known.wrist.x, wrist.y - known.wrist.y) };
      }),
    );
    pairs.sort((a, b) => a.d - b.d);
    const matched = new Map<number, (typeof this.known)[number]>();
    const used = new Set<string>();
    for (const { hand, known, d } of pairs) {
      if (d > MATCH_DISTANCE || matched.has(hand) || used.has(known.id)) continue;
      matched.set(hand, known);
      used.add(known.id);
    }
    return hands.map((landmarks, i) => {
      let known = matched.get(i);
      if (!known) {
        known = { id: `mano${this.next++}`, wrist: { x: 0, y: 0 }, seen: now };
        this.known.push(known);
      }
      known.wrist = landmarks[0] as Point;
      known.seen = now;
      return { id: known.id, landmarks };
    });
  }
}

/** Sin GPU real, WebGL se emula y MediaPipe va varias veces más lento que en la CPU. */
function hasSoftwareGpu(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return true;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

export class HandTracker {
  readonly video = document.createElement("video");
  onHands: (hands: TrackedHand[], time: number) => void = () => {};
  /** Media móvil de lo que tarda en analizar un fotograma. */
  inferenceMs = 0;
  delegate: "GPU" | "CPU" | null = null;
  /** Fuerza la CPU en equipos donde la GPU falla o va por software. */
  preferCpu = hasSoftwareGpu();
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private identity = new HandIdentity();
  private readonly frame = document.createElement("canvas");
  private frameContext: CanvasRenderingContext2D | null = null;
  private lastVideoTime = -1;
  private newFrame = false;
  private frameSeenAt = Number.NEGATIVE_INFINITY;
  private lastTimestamp = 0;

  constructor() {
    this.video.muted = true;
    this.video.playsInline = true;
    const onFrame = () => {
      this.newFrame = true;
      this.frameSeenAt = performance.now();
      this.video.requestVideoFrameCallback(onFrame);
    };
    this.video.requestVideoFrameCallback?.(onFrame);
  }

  get running(): boolean {
    return this.stream !== null && this.landmarker !== null;
  }

  async openCamera(): Promise<void> {
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new DOMException("Sin acceso a la cámara", "NotFoundError");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 960 },
        height: { ideal: 540 },
        frameRate: { ideal: 60 },
      },
    });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  closeCamera(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.video.srcObject = null;
    this.lastVideoTime = -1;
  }

  async loadModel(assets: TrackingAssets, onProgress: (ratio: number) => void): Promise<void> {
    if (this.landmarker) return;
    const total = assets.bytes.wasm + assets.bytes.model;
    let received = 0;
    const count = (bytes: number) => {
      received += bytes;
      onProgress(Math.min(1, received / total));
    };
    const [encodedModel, wasm] = await Promise.all([
      download(assets.model, count),
      download(assets.wasm, count),
    ]);
    const model = decodeBase64(new TextDecoder().decode(encodedModel));
    const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: "application/wasm" }));
    const create = (delegate: "GPU" | "CPU", wasmBinaryPath: string) =>
      HandLandmarker.createFromOptions(
        { wasmLoaderPath: assets.loader, wasmBinaryPath },
        {
          baseOptions: { modelAssetBuffer: model.slice(), delegate },
          runningMode: "VIDEO",
          numHands: 2,
        },
      );
    const attempts = [
      ["GPU", wasmUrl],
      ["GPU", assets.wasm],
      ["CPU", assets.wasm],
    ] as const;
    let failure: unknown;
    for (const [delegate, url] of attempts) {
      if (this.preferCpu && delegate === "GPU") continue;
      try {
        this.landmarker = await create(delegate, url);
        this.delegate = delegate;
        break;
      } catch (error) {
        failure = error;
      }
    }
    URL.revokeObjectURL(wasmUrl);
    if (!this.landmarker) throw failure;
  }

  /** Llamar en cada requestAnimationFrame. Devuelve true si procesó un fotograma nuevo. */
  poll(now: number): boolean {
    const { video, landmarker } = this;
    if (!landmarker || !this.stream || video.readyState < 2) return false;
    // currentTime avanza también entre fotogramas de la cámara: repetir la misma imagen falsearía
    // la velocidad del dedo. Solo se usa si el navegador no avisa de cada fotograma.
    const notified = now - this.frameSeenAt < 200;
    if (notified ? !this.newFrame : video.currentTime === this.lastVideoTime) return false;
    this.newFrame = false;
    this.lastVideoTime = video.currentTime;
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, Math.round(now));
    const startedAt = performance.now();
    const { landmarks } = landmarker.detectForVideo(this.grabFrame(), this.lastTimestamp);
    const elapsed = performance.now() - startedAt;
    this.inferenceMs = this.inferenceMs ? this.inferenceMs * 0.9 + elapsed * 0.1 : elapsed;
    const mirrored = landmarks.map((hand) => hand.map((p) => ({ x: 1 - p.x, y: p.y })));
    this.onHands(this.identity.assign(mirrored, now), now);
    return true;
  }

  /**
   * Copia el fotograma a un lienzo propio. Si el navegador reescala la cámara, MediaPipe puede leer
   * el vídeo a su tamaño original y devolver los puntos desplazados respecto a la imagen visible.
   */
  private grabFrame(): HTMLCanvasElement {
    const { video, frame } = this;
    const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth);
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (frame.width !== width || frame.height !== height) {
      frame.width = width;
      frame.height = height;
    }
    this.frameContext ??= frame.getContext("2d", {
      alpha: false,
      willReadFrequently: this.delegate === "CPU",
    });
    this.frameContext?.drawImage(video, 0, 0, width, height);
    return frame;
  }
}

/** El modelo viaja como texto porque algunos alojamientos rechazan extensiones binarias desconocidas. */
function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function download(
  url: string,
  onBytes: (bytes: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`No se pudo descargar ${url}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
