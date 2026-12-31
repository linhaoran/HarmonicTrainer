import { ParsedNote, TabOption } from '../types/music';

export interface TabOptimizerConfig {
  /** Comfortable consecutive beats in the same breath direction before quadratic penalty kicks in */
  comfortBeats?: number;
  /** Weight for quadratic breath-streak penalty */
  breathPenaltyWeight?: number;
  /** Weight per hole jump distance */
  holeJumpWeight?: number;
  /** Cost for toggling slide state */
  slideToggleWeight?: number;
  /** Slight cost for holding slide when an unslided alternative exists */
  slideBaseCost?: number;
  /** Rest gap (in beats) that resets breath streak */
  restResetBeats?: number;
}

const DEFAULT_CONFIG: Required<TabOptimizerConfig> = {
  comfortBeats: 4.0,
  breathPenaltyWeight: 1.65,
  holeJumpWeight: 1.05,
  slideToggleWeight: 0.75,
  slideBaseCost: 0.35,
  restResetBeats: 1.0,
};

const MAX_BUCKET = 24; // Quantized in 0.5-beat units => up to 12 beats

function toStreakBucket(beats: number): number {
  return Math.min(MAX_BUCKET, Math.max(1, Math.round(beats * 2)));
}

function breathPenalty(streakBeats: number, comfortBeats: number, weight: number): number {
  if (streakBeats <= comfortBeats) return 0;
  const excess = streakBeats - comfortBeats;
  return weight * excess * excess;
}

/**
 * Breath-balanced Viterbi DP tab optimizer.
 * State space: (optIdx, streakBucket) tracking consecutive beats in the same breath direction.
 * Actively leverages enharmonic breath swaps (e.g. F: (2) <-> 2*, C: 5 <-> (4)*) to prevent long
 * all-blow or all-draw runs.
 */
export function optimizeHarmonicaTabs(
  notes: ParsedNote[],
  overrides: Record<string, TabOption> = {},
  config: TabOptimizerConfig = {}
): ParsedNote[] {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  if (notes.length === 0) return notes;

  // Build candidate list per playable note
  interface StepNode {
    noteIdx: number;
    candidates: TabOption[];
  }

  const playableSteps: StepNode[] = [];
  for (let i = 0; i < notes.length; i++) {
    if (notes[i].options.length > 0) {
      playableSteps.push({ noteIdx: i, candidates: notes[i].options });
    }
  }

  if (playableSteps.length === 0) {
    return notes.map((n) => ({ ...n, autoTab: null, activeTab: null }));
  }

  const N = playableSteps.length;

  // dp[step][optIdx][bucket] = min cost
  // backPtr[step][optIdx][bucket] = { prevOptIdx, prevBucket }
  const dp: Array<Array<Float64Array>> = new Array(N);
  const backOpt: Array<Array<Int16Array>> = new Array(N);
  const backBucket: Array<Array<Int16Array>> = new Array(N);

  for (let s = 0; s < N; s++) {
    const k = playableSteps[s].candidates.length;
    dp[s] = new Array(k);
    backOpt[s] = new Array(k);
    backBucket[s] = new Array(k);
    for (let o = 0; o < k; o++) {
      dp[s][o] = new Float64Array(MAX_BUCKET + 1).fill(Infinity);
      backOpt[s][o] = new Int16Array(MAX_BUCKET + 1).fill(-1);
      backBucket[s][o] = new Int16Array(MAX_BUCKET + 1).fill(-1);
    }
  }

  // Initialize step 0
  const firstNote = notes[playableSteps[0].noteIdx];
  const firstBucket = toStreakBucket(firstNote.durationBeats);
  for (let o = 0; o < playableSteps[0].candidates.length; o++) {
    const opt = playableSteps[0].candidates[o];
    const baseCost =
      (opt.slide ? cfg.slideBaseCost : 0) +
      breathPenalty(firstNote.durationBeats, cfg.comfortBeats, cfg.breathPenaltyWeight);
    dp[0][o][firstBucket] = baseCost;
  }

  // Forward pass
  for (let s = 1; s < N; s++) {
    const prevNote = notes[playableSteps[s - 1].noteIdx];
    const currNote = notes[playableSteps[s].noteIdx];
    const restGap = Math.max(0, currNote.startBeat - (prevNote.startBeat + prevNote.durationBeats));
    const resetStreak = restGap >= cfg.restResetBeats;

    const prevCands = playableSteps[s - 1].candidates;
    const currCands = playableSteps[s].candidates;

    for (let co = 0; co < currCands.length; co++) {
      const cOpt = currCands[co];
      const baseCost = cOpt.slide ? cfg.slideBaseCost : 0;

      for (let po = 0; po < prevCands.length; po++) {
        const pOpt = prevCands[po];

        const holeDist = Math.abs(cOpt.hole - pOpt.hole);
        const slideToggle = cOpt.slide !== pOpt.slide ? cfg.slideToggleWeight : 0;
        const sameBreath = cOpt.action === pOpt.action;
        const breathSwitchCost = sameBreath ? 0 : 0.2;
        const transBase =
          baseCost + holeDist * cfg.holeJumpWeight + slideToggle + breathSwitchCost;

        for (let pb = 1; pb <= MAX_BUCKET; pb++) {
          const prevCost = dp[s - 1][po][pb];
          if (prevCost === Infinity) continue;

          const newStreakBeats =
            sameBreath && !resetStreak ? pb / 2 + currNote.durationBeats : currNote.durationBeats;
          const nb = toStreakBucket(newStreakBeats);

          const bPen = breathPenalty(newStreakBeats, cfg.comfortBeats, cfg.breathPenaltyWeight);
          const total = prevCost + transBase + bPen;

          if (total < dp[s][co][nb]) {
            dp[s][co][nb] = total;
            backOpt[s][co][nb] = po;
            backBucket[s][co][nb] = pb;
          }
        }
      }
    }
  }

  // Backtrack optimal path
  let bestOpt = 0;
  let bestBucket = 1;
  let bestTotal = Infinity;
  const lastK = playableSteps[N - 1].candidates.length;
  for (let o = 0; o < lastK; o++) {
    for (let b = 1; b <= MAX_BUCKET; b++) {
      if (dp[N - 1][o][b] < bestTotal) {
        bestTotal = dp[N - 1][o][b];
        bestOpt = o;
        bestBucket = b;
      }
    }
  }

  const chosenAutoByNoteIdx = new Map<number, TabOption>();
  let curO = bestOpt;
  let curB = bestBucket;
  for (let s = N - 1; s >= 0; s--) {
    chosenAutoByNoteIdx.set(playableSteps[s].noteIdx, playableSteps[s].candidates[curO]);
    const pO = backOpt[s][curO][curB];
    const pB = backBucket[s][curO][curB];
    if (pO >= 0 && pB >= 0) {
      curO = pO;
      curB = pB;
    }
  }

  // Apply autoTab and non-destructive writtenBeat overrides
  return notes.map((note) => {
    const autoTab = chosenAutoByNoteIdx.get(note.index) || null;
    const overrideKey = note.writtenBeat.toFixed(4);
    const manualOverride = overrides[overrideKey];

    // Validate that manual override is still valid for this note's MIDI options
    const validOverride =
      manualOverride && note.options.some((o) => o.key === manualOverride.key)
        ? manualOverride
        : null;

    return {
      ...note,
      autoTab,
      activeTab: validOverride || autoTab,
    };
  });
}
