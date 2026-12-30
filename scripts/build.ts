/** Genera dist/: una carpeta estática, sin dependencias externas salvo las fuentes. */
import { rm } from "node:fs/promises";
import { loadModel } from "./fetch-model.ts";

export async function build(): Promise<void> {
  const wasmDir = "node_modules/@mediapipe/tasks-vision/wasm";
  const wasm = Bun.file(`${wasmDir}/vision_wasm_internal.wasm`);

  const encodedModel = Buffer.from(await loadModel()).toString("base64");
  await rm("dist", { recursive: true, force: true });
  const result = await Bun.build({
    entrypoints: ["src/main.ts", "src/karplus-strong-processor.ts"],
    outdir: "dist",
    target: "browser",
    define: { WASM_BYTES: String(wasm.size), MODEL_BYTES: String(encodedModel.length) },
  });
  if (!result.success) throw new AggregateError(result.logs, "Error al compilar");

  await Bun.write("dist/index.html", Bun.file("src/index.html"));
  await Bun.write("dist/favicon.svg", Bun.file("src/favicon.svg"));
  await Bun.write("dist/_headers", Bun.file("src/_headers"));
  await Bun.write("dist/style.css", Bun.file("src/style.css"));
  await Bun.write("dist/mediapipe/vision_wasm_internal.wasm", wasm);
  await Bun.write(
    "dist/mediapipe/vision_wasm_internal.js",
    Bun.file(`${wasmDir}/vision_wasm_internal.js`),
  );
  await Bun.write("dist/mediapipe/hand_landmarker.txt", encodedModel);
  await Bun.write(
    "dist/mediapipe/LICENSE.txt",
    Bun.file("node_modules/@mediapipe/tasks-vision/LICENSE"),
  );
}

if (import.meta.main) {
  await build();
  console.log("Listo: dist/");
}
