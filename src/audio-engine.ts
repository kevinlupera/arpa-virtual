/** Web Audio: AudioWorklet → ganancia maestra → limitador → recorte suave. */
import type { HarpString } from "./harp-state.ts";
import type { PluckParams } from "./karplus-strong.ts";

export class AudioEngine {
  damping = 0.996;
  brightness = 0.5;
  activeVoices = 0;
  context: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  private node: AudioWorkletNode | null = null;
  private master: GainNode | null = null;
  private volume = 0.8;

  /** Debe llamarse desde un clic: el navegador bloquea el audio hasta entonces. */
  async start(processorUrl: string): Promise<void> {
    if (this.node) {
      await this.context?.resume();
      return;
    }
    this.context ??= new AudioContext({ latencyHint: "interactive" });
    const context = this.context;
    const resumed = context.resume();
    await loadProcessor(context, processorUrl);

    this.node = new AudioWorkletNode(context, "karplus-strong", {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    this.node.port.onmessage = (event: MessageEvent<number>) => {
      this.activeVoices = event.data;
    };
    this.master = new GainNode(context, { gain: this.volume });
    const limiter = new DynamicsCompressorNode(context, {
      threshold: -8,
      knee: 4,
      ratio: 20,
      attack: 0.002,
      release: 0.12,
    });
    const curve = Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 1.2));
    const clip = new WaveShaperNode(context, { curve });
    this.analyser = new AnalyserNode(context, { fftSize: 2048 });
    this.node.connect(this.master).connect(limiter).connect(clip).connect(context.destination);
    clip.connect(this.analyser);
    await resumed;
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(volume, this.context.currentTime, 0.02);
    }
  }

  pluck(string: HarpString, velocity: number, pan: number, delayMs = 0): void {
    if (!this.node || !this.context) return;
    const message: PluckParams = {
      id: string.id,
      frequency: string.frequency,
      velocity,
      damping: this.damping,
      brightness: this.brightness,
      pan,
      delaySamples: (delayMs / 1000) * this.context.sampleRate,
    };
    this.node.port.postMessage(message);
  }
}

async function loadProcessor(context: AudioContext, url: string): Promise<void> {
  try {
    await context.audioWorklet.addModule(url);
  } catch (error) {
    // Algunas páginas aisladas solo aceptan el módulo como blob.
    const response = await fetch(url);
    if (!response.ok) throw error;
    const blobUrl = URL.createObjectURL(
      new Blob([await response.text()], { type: "text/javascript" }),
    );
    await context.audioWorklet.addModule(blobUrl);
    URL.revokeObjectURL(blobUrl);
  }
}
