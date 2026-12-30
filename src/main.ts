import { AudioEngine } from "./audio-engine.ts";
import { type FingerMode, toCanvas, toHandInput } from "./hand-input.ts";
import { HarpState, type HarpString, type Point, type ScaleId } from "./harp-state.ts";
import { type HandInput, type HarpEvent, InteractionEngine } from "./physics.ts";
import { Renderer } from "./renderer.ts";
import { HandTracker } from "./tracking.ts";

// Tamaños reales de los archivos, que inserta scripts/build.ts.
declare const WASM_BYTES: number;
declare const MODEL_BYTES: number;

const ASSETS = {
  loader: new URL("mediapipe/vision_wasm_internal.js", document.baseURI).href,
  wasm: new URL("mediapipe/vision_wasm_internal.wasm", document.baseURI).href,
  model: new URL("mediapipe/hand_landmarker.txt", document.baseURI).href,
  bytes: { wasm: WASM_BYTES, model: MODEL_BYTES },
};
const PROCESSOR_URL = new URL("karplus-strong-processor.js", document.baseURI).href;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>("stage");
const startScreen = el("start");
const startStatus = el("start-status");
const cameraButton = el<HTMLButtonElement>("camera");
const toast = el("toast");
const undoButton = el<HTMLButtonElement>("undo");

const state = new HarpState();
const engine = new InteractionEngine(state);
const audio = new AudioEngine();
const tracker = new HandTracker();
const renderer = new Renderer(canvas);

let fingerMode: FingerMode = "all";
let showLandmarks = true;
let showVideo = true;
let hands: Point[][] = [];
let handTips: Point[] = [];
let handsSeenAt = 0;
let liveHands = 0;
let undoStrings: HarpString[] = [];

/** Arpa muda de la pantalla inicial. */
const demo = new HarpState();
const DEMO_STRINGS = 11;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let demoAt = 0;

/** Cuerdas de distinto largo en la mitad superior, repartidas según el ancho disponible. */
function playDemo(now: number): void {
  const spread = renderer.width < 720 ? 0.72 : 0.34;
  demo.size = { width: renderer.width, height: renderer.height };
  if (demo.strings.length === 0) {
    for (let i = 0; i < DEMO_STRINGS; i++) {
      demo.hang({ x: 0, y: 0 }, { x: demo.unit * (0.5 - i * 0.03), y: 0 });
    }
  }
  demo.strings.forEach((s, i) => {
    const n = i / (DEMO_STRINGS - 1);
    s.a = { x: 0.5 + (n - 0.5) * spread, y: 0.1 + 0.06 * Math.sin(Math.PI * n) };
    s.b = { x: 0.5 + (n - 0.5) * spread * 0.86, y: 0.48 - 0.2 * n };
  });
  if (calm.matches || now - demoAt < 420) return;
  demoAt = now;
  const step = Math.floor(now / 420) % (2 * DEMO_STRINGS - 2);
  const string = demo.strings[step < DEMO_STRINGS ? step : 2 * DEMO_STRINGS - 2 - step];
  if (string) demo.pluck(string, 0.4, 0.5, now);
}

// ---------- Eventos del motor ----------

function sound(string: HarpString, velocity: number, delayMs = 0): void {
  const [a, b] = state.ends(string);
  const pan = Math.min(1, Math.max(-1, (a.x + b.x) / state.size.width - 1)) * 0.6;
  audio.pluck(string, velocity, pan, delayMs);
}

function apply(events: HarpEvent[], now: number): void {
  for (const event of events) {
    if (event.type === "pluck") {
      const { string, velocity, contact, direction, delayMs } = event;
      const at = now + delayMs;
      state.pluck(string, velocity, contact, at);
      sound(string, velocity, delayMs);
      if (!calm.matches) {
        const [a, b] = state.ends(string);
        const point = { x: a.x + (b.x - a.x) * contact, y: a.y + (b.y - a.y) * contact };
        renderer.burst(point, direction, velocity, string.note, at);
      }
      log(`pluck ${string.note}`, `${Math.round(event.speed)} px/s`);
    } else if (event.type === "hang") {
      state.pluck(event.string, 0.45, 0.5, now);
      sound(event.string, 0.45);
      log("string", event.string.note);
    } else if (event.type === "remove") {
      showToast(`Cuerda ${event.string.note} quitada`, [event.string]);
      log("remove", event.string.note);
    } else {
      log(event.type, "");
    }
  }
  if (events.length > 0) updateCount();
}

const logList = el("log");
function log(name: string, detail: string): void {
  const row = document.createElement("li");
  for (const text of [name, detail]) {
    const cell = document.createElement("span");
    cell.textContent = text;
    row.append(cell);
  }
  logList.prepend(row);
  while (logList.children.length > 6) logList.lastChild?.remove();
}

function updateCount(): void {
  el("count").textContent = String(state.strings.length);
  const hint = el("hint");
  hint.hidden = state.strings.length > 0 || !startScreen.hidden;
  hint.textContent = tracker.running
    ? "Pellizca con las dos manos, sepáralas y suelta"
    : "Arrastra para estirar una cuerda y suelta";
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(text: string, restorable: HarpString[] = []): void {
  el("toast-text").textContent = text;
  undoStrings = restorable;
  undoButton.hidden = restorable.length === 0;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 6000);
}

undoButton.addEventListener("click", () => {
  state.restore(undoStrings);
  toast.hidden = true;
  updateCount();
});

// ---------- Manos ----------

tracker.onHands = (tracked, now) => {
  const video = { width: tracker.video.videoWidth, height: tracker.video.videoHeight };
  const { size } = state;
  liveHands = tracked.length;
  const inputs = tracked.map((hand) => toHandInput(hand, video, size, fingerMode));
  hands = tracked.map((hand) => hand.landmarks.map((p) => toCanvas(p, video, size)));
  handTips = inputs.flatMap((input) => input.tips);
  handsSeenAt = now;
  apply(engine.update(inputs, now), now);
};

// ---------- Ratón y pantalla táctil: mantener pulsado estira una cuerda desde el punto inicial ----------

const pointers = new Map<number, { x: number; y: number; down: boolean }>();

function pointerInput(id: number, p: { x: number; y: number; down: boolean }): HandInput {
  return {
    id: `puntero${id}`,
    solo: true,
    tips: [{ finger: 8, x: p.x, y: p.y }],
    pinch: { x: p.x, y: p.y, distance: p.down ? 0 : 1, palm: 1 },
  };
}

function onPointer(event: PointerEvent): void {
  if (!startScreen.hidden) return;
  const box = canvas.getBoundingClientRect();
  const down = (event.buttons & 1) === 1;
  if (event.type === "pointerdown") canvas.setPointerCapture(event.pointerId);
  const point = {
    x: event.clientX - box.left,
    y: event.clientY - box.top,
    down,
  };
  pointers.set(event.pointerId, point);
  const now = performance.now();
  apply(engine.update([pointerInput(event.pointerId, point)], now), now);
  if (event.type === "pointerup" && event.pointerType !== "mouse") {
    pointers.delete(event.pointerId);
  }
}
for (const type of ["pointerdown", "pointermove", "pointerup"] as const) {
  canvas.addEventListener(type, onPointer);
}
for (const type of ["pointerleave", "pointercancel"] as const) {
  canvas.addEventListener(type, (event) => pointers.delete(event.pointerId));
}

// ---------- Bucle ----------

let frames = 0;
let statsAt = performance.now();

function frame(): void {
  const now = performance.now();
  state.size = { width: renderer.width, height: renderer.height };
  try {
    tracker.poll(now);
  } catch (error) {
    console.error(error);
    stopCamera();
    showToast("El seguimiento de manos se detuvo. Vuelve a encender la cámara.");
  }
  // Un puntero quieto no emite eventos: sin esto, el tiempo de pellizco no avanzaría.
  if (pointers.size > 0) {
    apply(
      engine.update(
        [...pointers].map(([id, p]) => pointerInput(id, p)),
        now,
      ),
      now,
    );
  }
  if (now - handsSeenAt > 250) {
    hands = [];
    handTips = [];
  }
  const intro = !startScreen.hidden;
  if (intro) playDemo(now);
  const shown = intro ? demo : state;
  shown.step(now);
  const stretches = engine.stretches();
  el("hint").style.visibility = stretches.length > 0 ? "hidden" : "visible";
  renderer.draw(
    {
      state: shown,
      stretches,
      holds: engine.holds(now),
      tips: handTips,
      hands: showLandmarks ? hands : [],
      video: !intro && showVideo && tracker.running ? tracker.video : null,
      labels: !intro && renderer.width > 480,
    },
    now,
  );
  frames++;
  if (now - statsAt >= 500) {
    const running = tracker.running;
    const count = running && hands.length > 0 ? liveHands : 0;
    el("live-hands").textContent = String(count);
    el("live-points").textContent = String(count * 21);
    el("live-ms").textContent = running ? tracker.inferenceMs.toFixed(1) : "–";
    el("live-fps").textContent = String(Math.round((frames * 1000) / (now - statsAt)));
    frames = 0;
    statsAt = now;
  }
  requestAnimationFrame(frame);
}

// ---------- Inicio y cámara ----------

function cameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") {
    return "La cámara no tiene permiso. Si acabas de aceptarlo, pulsa otra vez el botón. Si no, revisa el permiso del navegador o toca con el ratón.";
  }
  if (name === "NotFoundError") return "No encuentro ninguna cámara. Puedes tocar con el ratón.";
  if (name === "NotReadableError")
    return "Otra aplicación está usando la cámara. Ciérrala y repite.";
  return "No se pudo cargar el seguimiento de manos. Repite, o toca con el ratón.";
}

async function startCamera(report: (text: string) => void): Promise<boolean> {
  try {
    report("Pidiendo permiso para la cámara…");
    await tracker.openCamera();
    report("Descargando el detector de manos… 0 %");
    await tracker.loadModel(ASSETS, (ratio) =>
      report(
        ratio < 1
          ? `Descargando el detector de manos… ${Math.round(ratio * 100)} %`
          : "Preparando el detector…",
      ),
    );
    showCameraState(true);
    return true;
  } catch (error) {
    console.error(error);
    stopCamera();
    report(cameraError(error));
    return false;
  }
}

function showCameraState(on: boolean): void {
  const label = on ? "Apagar cámara" : "Encender cámara";
  cameraButton.classList.toggle("on", on);
  cameraButton.title = label;
  cameraButton.setAttribute("aria-label", label);
  updateCount();
}

function stopCamera(): void {
  tracker.closeCamera();
  engine.reset();
  hands = [];
  handTips = [];
  showCameraState(false);
}

async function begin(withCamera: boolean): Promise<void> {
  const buttons = startScreen.querySelectorAll("button");
  for (const b of buttons) b.disabled = true;
  // El audio se desbloquea primero, dentro del clic.
  const audioReady = audio.start(PROCESSOR_URL).then(
    () => true,
    (error) => {
      console.error(error);
      return false;
    },
  );
  const report = (text: string) => {
    startStatus.textContent = text;
  };
  const cameraReady = !withCamera || (await startCamera(report));
  const soundReady = await audioReady;
  for (const b of buttons) b.disabled = false;
  if (!cameraReady) return;
  startScreen.hidden = true;
  el("live").hidden = false;
  document.body.classList.add("playing");
  wake();
  updateCount();
  if (!soundReady) showToast("No se pudo iniciar el sonido en este navegador.");
}

el("start-camera").addEventListener("click", () => begin(true));
el("start-mouse").addEventListener("click", () => begin(false));
cameraButton.addEventListener("click", async () => {
  if (tracker.running) {
    stopCamera();
    return;
  }
  cameraButton.disabled = true;
  if (await startCamera((text) => showToast(text))) toast.hidden = true;
  cameraButton.disabled = false;
});

// ---------- Controles ----------

const panel = el("panel");
const settingsButton = el<HTMLButtonElement>("settings");
function togglePanel(open: boolean): void {
  panel.hidden = !open;
  settingsButton.setAttribute("aria-expanded", String(open));
}
settingsButton.addEventListener("click", () => togglePanel(panel.hidden === true));
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || panel.hidden) return;
  togglePanel(false);
  settingsButton.focus();
});

// Al tocar con las manos el ratón está quieto: los botones se apartan hasta que se mueva.
let idleTimer: ReturnType<typeof setTimeout> | undefined;
function wake(): void {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (panel.hidden && tracker.running) document.body.classList.add("idle");
  }, 3000);
}
for (const type of ["pointermove", "pointerdown", "keydown"]) document.addEventListener(type, wake);

el<HTMLSelectElement>("scale").addEventListener("change", (event) => {
  state.setScale((event.target as HTMLSelectElement).value as ScaleId);
});
el("clear").addEventListener("click", () => {
  const removed = state.clear();
  engine.reset();
  updateCount();
  if (removed.length > 0) showToast("Arpa vacía", removed);
});
el("example").addEventListener("click", () => {
  const { width, height } = state.size;
  const removed = state.clear();
  for (let i = 0; i < 12; i++) {
    const x = (0.16 + i * 0.062) * width;
    state.hang({ x, y: height * 0.16 }, { x, y: height * (0.86 - i * 0.05) });
  }
  updateCount();
  if (removed.length > 0) showToast("Arpa de ejemplo", removed);
});
el<HTMLInputElement>("landmarks").addEventListener("change", (event) => {
  showLandmarks = (event.target as HTMLInputElement).checked;
});
el<HTMLInputElement>("video").addEventListener("change", (event) => {
  showVideo = (event.target as HTMLInputElement).checked;
});
el<HTMLInputElement>("show-live").addEventListener("change", (event) => {
  el("live").hidden = !(event.target as HTMLInputElement).checked;
});
el<HTMLSelectElement>("fingers").addEventListener("change", (event) => {
  fingerMode = (event.target as HTMLSelectElement).value as FingerMode;
});

function slider(id: string, digits: number, set: (value: number) => void): void {
  const input = el<HTMLInputElement>(id);
  const output = el(`${id}-value`);
  const update = () => {
    output.textContent = input.valueAsNumber.toFixed(digits).replace(".", ",");
    set(input.valueAsNumber);
  };
  input.addEventListener("input", update);
  update();
}

slider("zoom", 0, (v) => {
  state.zoom = v / 100;
});
slider("volume", 0, (v) => audio.setVolume(v / 100));
slider("damping", 4, (v) => {
  audio.damping = v;
});
slider("brightness", 2, (v) => {
  audio.brightness = v;
});
slider("pinch", 3, (v) => {
  engine.config.pinchThreshold = v;
});

// Estado accesible para las pruebas del navegador y para depurar en la consola.
Object.assign(window, { arpa: { state, engine, audio, tracker } });
updateCount();
requestAnimationFrame(frame);
