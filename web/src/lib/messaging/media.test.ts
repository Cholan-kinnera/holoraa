import { describe, expect, it } from "vitest";

import { WAVE_BARS, waveOf } from "./media";

describe("waveOf", () => {
  it("draws loud parts tall, relative to the loudest", () => {
    const samples = new Float32Array(4000).fill(0.02);
    samples[3999] = -0.2;
    const wave = waveOf(samples);
    expect(wave).toHaveLength(WAVE_BARS);
    expect(wave.at(-1)).toBe("9");
    expect(wave[0]).toBe("1");
  });

  it("stays flat for silence and for very short recordings", () => {
    expect(waveOf(new Float32Array(4000))).toBe("0".repeat(WAVE_BARS));
    expect(waveOf(new Float32Array(3))).toMatch(/^0{40}$/);
  });
});
