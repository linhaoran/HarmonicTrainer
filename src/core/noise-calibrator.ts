export interface NoiseCalibrationResult {
  rmsGate: number;
  p50: number;
  p90: number;
  sampleCount: number;
  isTooNoisy: boolean;
}

export interface NoiseCalibratorOptions {
  /** Skip initial cold-start transient from mic activation (default 150ms) */
  warmupMs?: number;
  /** Collection duration (default 1000ms, ~180 frames @ 188Hz) */
  collectMs?: number;
  /** Minimum clamped rmsGate (default 0.008) */
  minGate?: number;
  /** Maximum clamped rmsGate (default 0.075) */
  maxGate?: number;
  /** P90 threshold above which environment is flagged as too noisy (default 0.045) */
  noisyP90Threshold?: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

/**
 * Ambient noise adaptive calibrator.
 * Ignores the first 150ms of microphone cold-start transient, then gathers 1000ms of RMS samples
 * and uses P50 / P90 quantiles to compute a robust rmsGate clamped to [0.008, 0.075].
 */
export class NoiseCalibrator {
  private readonly warmupMs: number;
  private readonly collectMs: number;
  private readonly minGate: number;
  private readonly maxGate: number;
  private readonly noisyP90Threshold: number;

  private active = false;
  private startTimeMs = 0;
  private samples: number[] = [];

  constructor(options: NoiseCalibratorOptions = {}) {
    this.warmupMs = options.warmupMs ?? 150;
    this.collectMs = options.collectMs ?? 1000;
    this.minGate = options.minGate ?? 0.008;
    this.maxGate = options.maxGate ?? 0.075;
    this.noisyP90Threshold = options.noisyP90Threshold ?? 0.045;
  }

  public start(nowMs: number): void {
    this.active = true;
    this.startTimeMs = nowMs;
    this.samples = [];
  }

  public cancel(): void {
    this.active = false;
    this.samples = [];
  }

  public isActive(): boolean {
    return this.active;
  }

  /**
   * Feeds a raw RMS value with timestamp.
   * Returns { progress: 0..1, result: NoiseCalibrationResult | null }.
   */
  public feed(
    rms: number,
    timestampMs: number
  ): { progress: number; result: NoiseCalibrationResult | null } {
    if (!this.active) {
      return { progress: 0, result: null };
    }

    const elapsed = timestampMs - this.startTimeMs;
    const totalDuration = this.warmupMs + this.collectMs;
    const progress = Math.max(0, Math.min(1, elapsed / totalDuration));

    if (elapsed < this.warmupMs) {
      return { progress, result: null };
    }

    this.samples.push(rms);

    if (elapsed >= totalDuration) {
      this.active = false;
      const result = this.finalize();
      return { progress: 1, result };
    }

    return { progress, result: null };
  }

  private finalize(): NoiseCalibrationResult {
    const sorted = [...this.samples].sort((a, b) => a - b);
    const p50 = quantile(sorted, 0.5);
    const p90 = quantile(sorted, 0.9);

    const rawGate = Math.max(p50 * 2.4, p90 * 1.45, 0.008);
    const rmsGate = Math.max(this.minGate, Math.min(this.maxGate, Number(rawGate.toFixed(4))));
    const isTooNoisy = p90 >= this.noisyP90Threshold;

    return {
      rmsGate,
      p50: Number(p50.toFixed(4)),
      p90: Number(p90.toFixed(4)),
      sampleCount: sorted.length,
      isTooNoisy,
    };
  }
}
