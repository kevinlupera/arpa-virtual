/** Descarga una vez el modelo de manos oficial de MediaPipe (7,8 MB) y comprueba su integridad. */
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const MODEL_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1";
const PATH = "vendor/hand_landmarker.task";

const sha256 = (data: Uint8Array) => new Bun.CryptoHasher("sha256").update(data).digest("hex");

export async function loadModel(): Promise<Uint8Array> {
  const file = Bun.file(PATH);
  if (await file.exists()) {
    const saved = await file.bytes();
    if (sha256(saved) === MODEL_SHA256) return saved;
  }
  console.log("Descargando el modelo de manos…");
  const response = await fetch(MODEL_URL);
  if (!response.ok) throw new Error(`No se pudo descargar el modelo: ${response.status}`);
  const data = await response.bytes();
  if (sha256(data) !== MODEL_SHA256) throw new Error("El modelo descargado no es el esperado");
  await Bun.write(PATH, data);
  return data;
}
