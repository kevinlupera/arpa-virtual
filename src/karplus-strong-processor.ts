import { KarplusSynth, type PluckParams } from "./karplus-strong.ts";

// Globales de AudioWorkletGlobalScope, que lib.dom no declara.
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class KarplusStrongProcessor extends AudioWorkletProcessor {
  private readonly synth = new KarplusSynth(sampleRate);
  private lastCount = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<PluckParams>) => this.synth.pluck(event.data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0] ?? [];
    if (left && right) this.synth.render(left, right);
    const count = this.synth.activeVoices;
    if (count !== this.lastCount) {
      this.lastCount = count;
      this.port.postMessage(count);
    }
    return true;
  }
}

registerProcessor("karplus-strong", KarplusStrongProcessor);
