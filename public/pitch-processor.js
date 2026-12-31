/**
 * AudioWorkletProcessor: YIN Fundamental Frequency Estimator
 *
 * - Window size: 1024 samples
 * - Hop size: 256 samples (~5.33ms @ 48kHz, ~187.5 Hz frame rate)
 * - Frequency search range: 120 Hz ~ 2600 Hz (covers 16-hole C3=130.8Hz to C#7=2217Hz)
 * - Short-circuit silence gate: RMS < 0.003
 */
class YinPitchProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.windowSize = opts.windowSize || 1024;
    this.hopSize = opts.hopSize || 256;
    this.minFreq = opts.minFreq || 120;
    this.maxFreq = opts.maxFreq || 2600;
    this.yinThreshold = opts.yinThreshold || 0.2;
    this.silenceRms = opts.silenceRms || 0.003;

    this.buffer = new Float32Array(this.windowSize);
    this.bufferWritePos = 0;
    this.samplesSinceLastHop = 0;
    this.halfWindow = this.windowSize >> 1;
    this.diff = new Float32Array(this.halfWindow);
    this.cmnd = new Float32Array(this.halfWindow);

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'config') {
        if (typeof msg.minFreq === 'number') this.minFreq = msg.minFreq;
        if (typeof msg.maxFreq === 'number') this.maxFreq = msg.maxFreq;
        if (typeof msg.yinThreshold === 'number') this.yinThreshold = msg.yinThreshold;
        if (typeof msg.silenceRms === 'number') this.silenceRms = msg.silenceRms;
      }
    };
  }

  computeRms(buf) {
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      sumSq += v * v;
    }
    return Math.sqrt(sumSq / buf.length);
  }

  detectPitchYin(buf) {
    const half = this.halfWindow;
    const diff = this.diff;
    const cmnd = this.cmnd;

    const tauMin = Math.max(2, Math.floor(sampleRate / this.maxFreq));
    const tauMax = Math.min(half - 1, Math.ceil(sampleRate / this.minFreq));

    if (tauMin >= tauMax) {
      return { frequency: 0, clarity: 0 };
    }

    // Step 1: Difference function d(tau)
    diff[0] = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < half; i++) {
        const delta = buf[i] - buf[i + tau];
        sum += delta * delta;
      }
      diff[tau] = sum;
    }

    // Step 2: Cumulative mean normalized difference function (CMND)
    cmnd[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      runningSum += diff[tau];
      cmnd[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
    }

    // Step 3: Absolute threshold search inside [tauMin, tauMax]
    let bestTau = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (cmnd[tau] < this.yinThreshold) {
        while (tau + 1 <= tauMax && cmnd[tau + 1] < cmnd[tau]) {
          tau++;
        }
        bestTau = tau;
        break;
      }
    }

    // Fallback to global minimum in search band if below 0.55
    if (bestTau === -1) {
      let minVal = Infinity;
      let minIdx = -1;
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (cmnd[tau] < minVal) {
          minVal = cmnd[tau];
          minIdx = tau;
        }
      }
      if (minIdx !== -1 && minVal < 0.55) {
        bestTau = minIdx;
      } else {
        return { frequency: 0, clarity: 0 };
      }
    }

    // Step 4: Parabolic interpolation around bestTau
    let refinedTau = bestTau;
    if (bestTau > tauMin && bestTau < tauMax) {
      const s0 = cmnd[bestTau - 1];
      const s1 = cmnd[bestTau];
      const s2 = cmnd[bestTau + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-12) {
        const shift = (s2 - s0) / denom;
        if (Math.abs(shift) <= 1) {
          refinedTau = bestTau + shift;
        }
      }
    }

    const frequency = refinedTau > 0 ? sampleRate / refinedTau : 0;
    const clarity = Math.max(0, Math.min(1, 1 - cmnd[bestTau]));

    if (frequency < this.minFreq || frequency > this.maxFreq) {
      return { frequency: 0, clarity: 0 };
    }

    return { frequency, clarity };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channelData = input[0];
    if (!channelData || channelData.length === 0) return true;

    const frameLen = channelData.length;

    if (this.bufferWritePos < this.windowSize) {
      const remaining = this.windowSize - this.bufferWritePos;
      const toCopy = Math.min(frameLen, remaining);
      for (let i = 0; i < toCopy; i++) {
        this.buffer[this.bufferWritePos++] = channelData[i];
      }
      if (this.bufferWritePos < this.windowSize) {
        return true;
      }
      // If channelData had extra samples beyond filling the initial window, slide them in
      const overflow = frameLen - toCopy;
      if (overflow > 0) {
        this.buffer.copyWithin(0, overflow);
        for (let i = 0; i < overflow; i++) {
          this.buffer[this.windowSize - overflow + i] = channelData[toCopy + i];
        }
      }
      this.samplesSinceLastHop = this.hopSize; // Trigger first detection immediately once full
    } else {
      // Fast block slide of window buffer
      this.buffer.copyWithin(0, frameLen);
      this.buffer.set(channelData, this.windowSize - frameLen);
      this.samplesSinceLastHop += frameLen;
    }

    if (this.samplesSinceLastHop >= this.hopSize) {
      this.samplesSinceLastHop %= this.hopSize;

      const rms = this.computeRms(this.buffer);
      const timestampMs = currentTime * 1000;

        if (rms < this.silenceRms) {
          this.port.postMessage({
            type: 'pitch',
            frequency: 0,
            clarity: 0,
            rms,
            timestampMs,
          });
        } else {
          const { frequency, clarity } = this.detectPitchYin(this.buffer);
          this.port.postMessage({
            type: 'pitch',
            frequency,
            clarity,
            rms,
            timestampMs,
          });
        }
      }
    }

    return true;
  }
}

registerProcessor('yin-pitch-processor', YinPitchProcessor);
