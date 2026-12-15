// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

export type TempoResult = {
  bpm: number
  /**
   * Where audible sound begins (ms) — RMS gate after leading silence.
   * Count-in ends here; metronome continues from this grid origin.
   */
  firstBeatMs: number
  /** @deprecated alias of firstBeatMs */
  beatOffsetMs: number
  confidence: number
  /** Which path produced the tempo: kick band vs full-band fallback. */
  path?: 'kick' | 'full'
}

/**
 * Historic bugs:
 *  - 1.6.7: many tracks reported ~197 BPM (autocorrelation false peak on the
 *    short-lag edge). The comb score below has no lag edge.
 *  - 1.6.9: a real 164 BPM rock track came out as 153.8. Cause: autocorrelation
 *    lag at a 200 Hz envelope is an integer (73 vs 74 → 164.4 / 162.2 BPM), the
 *    per-window peak was snapped to the wrong lag, and three 16 s windows were
 *    averaged by weight. Now: fractional-period beat-grid (comb) score, windows
 *    cover the whole region, and the result is refined on the whole region.
 */

const MIN_BPM = 70
const MAX_BPM = 200
const PREFER_MIN = 80
const PREFER_MAX = 180
const ENV_HZ = 400
const RMS_WIN_SEC = 0.02
/** Per-window length for multi-window voting. */
const WINDOW_SEC = 16
const KICK_LO_HZ = 40
const KICK_HI_HZ = 150

export type DetectProgress = {
  phase: string
  current: number
  total: number
}

function roundBpm(bpm: number): number {
  const nearest = Math.round(bpm)
  if (Math.abs(bpm - nearest) <= 0.15) return nearest
  return Math.round(bpm * 10) / 10
}

function mixMono(buffer: AudioBuffer, startSample: number, length: number): Float32Array {
  const nCh = buffer.numberOfChannels
  const out = new Float32Array(length)
  for (let c = 0; c < nCh; c++) {
    const ch = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) {
      out[i]! += ch[startSample + i]! / nCh
    }
  }
  return out
}

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number }

/** RBJ Cookbook low-pass. */
function lowpass(freq: number, q: number, sr: number): Biquad {
  const w0 = (2 * Math.PI * freq) / sr
  const alpha = Math.sin(w0) / (2 * q)
  const cos = Math.cos(w0)
  const b0 = (1 - cos) / 2
  const b1 = 1 - cos
  const b2 = (1 - cos) / 2
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 }
}

/** RBJ Cookbook high-pass. */
function highpass(freq: number, q: number, sr: number): Biquad {
  const w0 = (2 * Math.PI * freq) / sr
  const alpha = Math.sin(w0) / (2 * q)
  const cos = Math.cos(w0)
  const b0 = (1 + cos) / 2
  const b1 = -(1 + cos)
  const b2 = (1 + cos) / 2
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 }
}

function applyBiquad(input: Float32Array, c: Biquad): Float32Array {
  const out = new Float32Array(input.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i]!
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2
    out[i] = y0
    x2 = x1
    x1 = x0
    y2 = y1
    y1 = y0
  }
  return out
}

/** Proper kick band: cascaded HP ~40 Hz + LP ~150 Hz (not a one-pole blend). */
export function bandpassKick(samples: Float32Array, sampleRate: number): Float32Array {
  const hp = highpass(KICK_LO_HZ, 0.707, sampleRate)
  const lp = lowpass(KICK_HI_HZ, 0.707, sampleRate)
  return applyBiquad(applyBiquad(samples, hp), lp)
}

/**
 * Onset strength: energy flux of the RMS envelope. Returns the envelope and
 * its real rate (sampleRate / hop), which is not exactly ENV_HZ.
 */
function onsetEnvelope(
  samples: Float32Array,
  sampleRate: number,
): { env: Float32Array; envHz: number } {
  // Fractional hop: block i covers [round(i*hop), round((i+1)*hop)), so the
  // envelope rate is exactly ENV_HZ for every sample rate (44100, 48000, 22050…)
  // instead of 400.9 vs 400.0 depending on Math.round(sampleRate / ENV_HZ).
  const hop = Math.max(1, sampleRate / ENV_HZ)
  const n = Math.floor((samples.length - 1) / hop)
  const env = new Float32Array(Math.max(1, n))
  let prev = 0
  for (let i = 0; i < n; i++) {
    const a = Math.round(i * hop)
    const b = Math.min(samples.length, Math.round((i + 1) * hop))
    const w = Math.max(1, b - a)
    let e = 0
    for (let j = a; j < b; j++) {
      const s = samples[j]!
      e += s * s
    }
    e = Math.sqrt(e / w)
    env[i] = Math.max(0, e - prev)
    prev = e
  }
  // Normalise by a high percentile (not the max) so one loud hit doesn't
  // flatten the rest, (98th percentile of the non-zero flux), then compress (sqrt) so quiet kicks still count.
  const nz = Float32Array.from(env.filter((v) => v > 0)).sort()
  const ref = nz[Math.min(nz.length - 1, Math.floor(nz.length * 0.98))] ?? 0
  const scale = ref > 0 ? 1 / ref : 0
  for (let i = 0; i < env.length; i++) env[i] = Math.sqrt(Math.min(1, env[i]! * scale))
  return { env, envHz: sampleRate / hop }
}

/**
 * First audible sample after leading silence (RMS gate).
 * This IS the metronome grid origin / «первая доля» for auto-detect.
 */
export function findSilenceEndSample(
  samples: Float32Array,
  sampleRate: number,
  opts?: { relativeThreshold?: number; absFloor?: number },
): number {
  const win = Math.max(1, Math.floor(sampleRate * RMS_WIN_SEC))
  const relative = opts?.relativeThreshold ?? 0.035
  const absFloor = opts?.absFloor ?? 1e-4
  const nWin = Math.floor(samples.length / win)
  if (nWin < 1) return 0

  const rms = new Float32Array(nWin)
  let peak = 0
  for (let w = 0; w < nWin; w++) {
    let e = 0
    const base = w * win
    for (let i = 0; i < win; i++) {
      const s = samples[base + i]!
      e += s * s
    }
    const r = Math.sqrt(e / win)
    rms[w] = r
    if (r > peak) peak = r
  }
  const thr = Math.max(peak * relative, absFloor)
  for (let w = 0; w < nWin; w++) {
    if (rms[w]! >= thr) {
      const base = w * win
      let localPeak = 0
      for (let i = 0; i < win && base + i < samples.length; i++) {
        localPeak = Math.max(localPeak, Math.abs(samples[base + i]!))
      }
      const sampleThr = Math.max(localPeak * 0.2, absFloor)
      for (let i = 0; i < win && base + i < samples.length; i++) {
        if (Math.abs(samples[base + i]!) >= sampleThr) return base + i
      }
      return base
    }
  }
  return 0
}

/** Phase-fold bins for the comb score. */
const FOLD_BINS = 48
/** The scan overshoots the legal range so a peak at the very edge is a real local maximum. */
const SCAN_MIN = MIN_BPM - 3
const SCAN_MAX = MAX_BPM + 3
/** Coarse scan step (BPM) for the multi-window vote. */
const SCAN_STEP = 0.1
/** Fine refinement: ±REFINE_SPAN (fraction of tempo), step in BPM. */
const REFINE_SPAN = 0.012
const REFINE_STEP = 0.02
/** Double the picked tempo when its fast grid is at least this strong… */
const DOUBLE_RATIO = 0.5
/** Window-vote peaks that get re-scored on the whole region. */
const MAX_CANDS = 8
/** Halve only when the slow grid is at least this close to the fast one… */
const HALF_TIE = 0.97
/** …and has less than this off-beat energy (a lone pulse train). */
const OFFBEAT_NONE = 0.15
/** …and half-beat-off energy is at least this fraction of on-beat energy. */
const OFFBEAT_RATIO = 0.5

type Onsets = { idx: Int32Array; val: Float32Array }

/** Keep only non-zero envelope samples (kick/onset env is mostly zeros). */
function sparseOnsets(env: Float32Array): Onsets {
  let n = 0
  for (let i = 0; i < env.length; i++) if (env[i]! > 0.02) n++
  const idx = new Int32Array(n)
  const val = new Float32Array(n)
  let k = 0
  for (let i = 0; i < env.length; i++) {
    if (env[i]! > 0.02) {
      idx[k] = i
      val[k] = env[i]!
      k++
    }
  }
  return { idx, val }
}

/**
 * Comb / beat-grid score: fold onsets in [from, to) modulo the beat period and
 * return how much sharper the best phase is than a flat profile (1 = flat).
 * Fractional periods, so no lag quantisation (unlike an autocorrelation lag).
 */
function foldProfile(
  on: Onsets,
  lo: number,
  hi: number,
  from: number,
  bpm: number,
  envHz: number,
  prof: Float64Array,
): number {
  const invP = bpm / (60 * envHz)
  prof.fill(0)
  let sum = 0
  for (let k = lo; k < hi; k++) {
    const x = (on.idx[k]! - from) * invP
    const ph = x - Math.floor(x)
    const v = on.val[k]!
    // Linear splat between the two nearest bin centres. A hard "bin = floor(ph*B)"
    // made bins unequally populated whenever the period (in env samples) was an
    // integer, which inflated the contrast at exactly such tempos (160 vs 150).
    // prof[k + 1] holds bin k; prof[0] / prof[B + 1] catch the wrap-around.
    const u = ph * FOLD_BINS + 0.5
    const i = u | 0
    const fr = u - i
    prof[i]! += v * (1 - fr)
    prof[i + 1]! += v * fr
    sum += v
  }
  prof[1]! += prof[FOLD_BINS + 1]!
  prof[FOLD_BINS]! += prof[0]!
  return sum
}

/** Smoothed (±1 bin) profile value. */
function smoothAt(prof: Float64Array, b: number): number {
  return (
    prof[b + 1]! +
    0.5 * (prof[((b + 1) % FOLD_BINS) + 1]! + prof[((b + FOLD_BINS - 1) % FOLD_BINS) + 1]!)
  )
}

function combContrast(
  on: Onsets,
  lo: number,
  hi: number,
  from: number,
  bpm: number,
  envHz: number,
  prof: Float64Array,
): number {
  const sum = foldProfile(on, lo, hi, from, bpm, envHz, prof)
  if (sum <= 0) return 0
  let mx = 0
  for (let b = 0; b < FOLD_BINS; b++) mx = Math.max(mx, smoothAt(prof, b))
  return mx / ((sum * 2) / FOLD_BINS)
}

/**
 * How much onset energy sits half a beat away from the main beat phase,
 * relative to the main phase (summed over windows). ~0 means the grid at
 * `bpm` is already the real pulse; a high value (kick/snare alternating,
 * 8th-note hits) means the real pulse is twice as fast.
 */
function offBeatRatio(
  on: Onsets,
  bounds: { from: number; lo: number; hi: number }[],
  bpm: number,
  envHz: number,
  prof: Float64Array,
): number {
  let main = 0
  let off = 0
  for (const w of bounds) {
    if (w.hi - w.lo < 8) continue
    foldProfile(on, w.lo, w.hi, w.from, bpm, envHz, prof)
    let mx = 0
    let at = 0
    for (let b = 0; b < FOLD_BINS; b++) {
      const v = smoothAt(prof, b)
      if (v > mx) {
        mx = v
        at = b
      }
    }
    main += mx
    off += smoothAt(prof, (at + FOLD_BINS / 2) % FOLD_BINS)
  }
  return main > 0 ? off / main : 0
}

/** First index in on.idx that is >= x. */
function lowerBound(on: Onsets, x: number): number {
  let lo = 0
  let hi = on.idx.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (on.idx[m]! < x) lo = m + 1
    else hi = m
  }
  return lo
}

function parabolic(y0: number, y1: number, y2: number): number {
  const d = y0 - 2 * y1 + y2
  if (d >= 0) return 0
  return Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / d))
}

type TempoVote = { bpm: number; confidence: number }

/**
 * Tempo of a (kick-band or full-band) signal:
 *  1. onset envelope at ~400 Hz;
 *  2. multi-window vote: the region is cut into ~16 s windows, each scores
 *     every tempo 70–200 by phase-folded beat-grid contrast; scores add up;
 *  3. octave: take the strongest tempo, double it (up to 180) if its fast
 *     grid is nearly as strong;
 *  4. refine: maximise beat-grid alignment over the WHOLE region in ±1.2 %
 *     (0.02 BPM steps) and interpolate the peak.
 * Generator so the async caller can yield to the UI between steps.
 */
function* estimateTempo(
  source: Float32Array,
  sr: number,
): Generator<void, TempoVote | null, void> {
  const { env, envHz } = onsetEnvelope(source, sr)
  if (env.length < envHz * 2) return null
  const on = sparseOnsets(env)
  if (on.idx.length < 8) return null
  const prof = new Float64Array(FOLD_BINS + 2)
  yield

  // --- multi-window vote ---
  const nWin = Math.max(1, Math.floor(env.length / (WINDOW_SEC * envHz)))
  const winLen = env.length / nWin
  const bounds: { from: number; lo: number; hi: number }[] = []
  for (let w = 0; w < nWin; w++) {
    const from = Math.round(w * winLen)
    const to = Math.round((w + 1) * winLen)
    bounds.push({ from, lo: lowerBound(on, from), hi: lowerBound(on, to) })
  }
  const nSteps = Math.floor((SCAN_MAX - SCAN_MIN) / SCAN_STEP) + 1
  const curve = new Float64Array(nSteps)
  const bpmAt = (s: number) => SCAN_MIN + s * SCAN_STEP
  for (let s = 0; s < nSteps; s++) {
    const bpm = bpmAt(s)
    let acc = 0
    for (const b of bounds) {
      if (b.hi - b.lo < 8) continue
      acc += Math.max(0, combContrast(on, b.lo, b.hi, b.from, bpm, envHz, prof) - 1)
    }
    curve[s] = acc / nWin
    if (s % 200 === 199) yield
  }
  const peakNear = (bpm: number, tol: number): number => {
    const a = Math.max(0, Math.round((bpm * (1 - tol) - SCAN_MIN) / SCAN_STEP))
    const z = Math.min(nSteps - 1, Math.round((bpm * (1 + tol) - SCAN_MIN) / SCAN_STEP))
    let best = -1
    for (let s = a; s <= z; s++) if (best < 0 || curve[s]! > curve[best]!) best = s
    return best
  }

  // --- candidates: strongest window-vote peaks, re-scored on the whole region ---
  const prefer = (b: number) => (b >= PREFER_MIN && b <= PREFER_MAX ? 1.06 : 1)
  const peaks: number[] = []
  for (let s = 1; s < nSteps - 1; s++) {
    const v = curve[s]!
    const b = bpmAt(s)
    if (v <= 0 || v < curve[s - 1]! || v < curve[s + 1]! || b < MIN_BPM || b > MAX_BPM) continue
    peaks.push(s)
  }
  peaks.sort((x, y) => curve[y]! * prefer(bpmAt(y)) - curve[x]! * prefer(bpmAt(x)))
  const cands: number[] = []
  for (const s of peaks) {
    if (cands.length >= MAX_CANDS) break
    if (cands.some((c) => Math.abs(bpmAt(c) - bpmAt(s)) < bpmAt(s) * 0.015)) continue
    cands.push(s)
  }
  if (!cands.length) return null

  /** Whole-region beat-grid alignment around `coarse`, parabolic peak. */
  const refine = (coarse: number): { bpm: number; contrast: number } => {
    const nRef = Math.round((coarse * REFINE_SPAN) / REFINE_STEP)
    const cs: number[] = []
    let bi = 0
    for (let r = -nRef; r <= nRef; r++) {
      cs.push(combContrast(on, 0, on.idx.length, 0, coarse + r * REFINE_STEP, envHz, prof))
      if (cs[cs.length - 1]! > cs[bi]!) bi = cs.length - 1
    }
    let bpm = coarse + (bi - nRef) * REFINE_STEP
    if (bi > 0 && bi < cs.length - 1) {
      bpm += parabolic(cs[bi - 1]!, cs[bi]!, cs[bi + 1]!) * REFINE_STEP
    }
    return { bpm, contrast: cs[bi]! }
  }
  let winner = { s: cands[0]!, bpm: 0, score: -Infinity }
  for (const s of cands) {
    const r = refine(bpmAt(s))
    const score = (r.contrast - 1) * prefer(r.bpm)
    if (score > winner.score) winner = { s, bpm: r.bpm, score }
    yield
  }

  // --- octave (down): the fast grid won only by a hair over its half, and the
  // half grid has all onsets on ONE phase (nothing between its beats) → the
  // real pulse is the slower one (clean 85 BPM pulse looks like 170 as well) ---
  if (winner.bpm / 2 >= PREFER_MIN) {
    const hS = peakNear(winner.bpm / 2, 0.01)
    if (hS >= 0 && curve[hS]! >= HALF_TIE * curve[winner.s]!) {
      const h = refine(bpmAt(hS))
      const wC = refine(winner.bpm).contrast
      if (
        h.contrast >= HALF_TIE * wC &&
        offBeatRatio(on, bounds, h.bpm, envHz, prof) < OFFBEAT_NONE
      ) {
        winner = { s: hS, bpm: h.bpm, score: winner.score }
      }
    }
  }

  // --- octave: a half-time grid won → go to the double only if there is real
  // energy between its beats AND the fast grid itself scores well ---
  let pickS = winner.s
  let doubled = false
  for (let i = 0; i < 2; i++) {
    const b = bpmAt(pickS)
    if (b * 2 > PREFER_MAX) break
    const dS = peakNear(b * 2, 0.01)
    if (dS < 0 || curve[dS]! < DOUBLE_RATIO * curve[pickS]!) break
    if (offBeatRatio(on, bounds, b, envHz, prof) < OFFBEAT_RATIO) break
    pickS = dS
    doubled = true
  }
  const finalBpm = doubled ? refine(bpmAt(pickS)).bpm : winner.bpm
  return { bpm: roundBpm(finalBpm), confidence: curve[pickS]! }
}

type Prepared = {
  firstBeatMs: number
  monoRegion: Float32Array
  kickRegion: Float32Array
  useKick: boolean
}

/** Silence end (= first beat) plus the sound-start → mid-track region. */
function prepareRegion(buffer: AudioBuffer): Prepared | null {
  const sr = buffer.sampleRate
  const total = buffer.length
  if (total < sr * 2) return null

  const probeLen = Math.min(total, Math.floor(30 * sr))
  const monoProbe = mixMono(buffer, 0, probeLen)
  const silenceSample = findSilenceEndSample(monoProbe, sr)
  const firstBeatMs = Math.round((silenceSample / sr) * 1000)

  const analyzeEnd = Math.min(total, Math.floor(total / 2))
  const regionEnd = Math.max(silenceSample + Math.floor(sr * 8), analyzeEnd)
  const end = Math.min(total, regionEnd)
  const soundStart = Math.min(silenceSample, Math.max(0, end - Math.floor(sr * 4)))
  const regionLen = end - soundStart
  if (regionLen < sr * 2) return null

  const monoRegion = mixMono(buffer, soundStart, regionLen)
  const kickRegion = bandpassKick(monoRegion, sr)
  // If kick band is weak vs full signal → acoustic / no kick (fallback)
  const kickEnergy = meanAbs(kickRegion)
  const fullEnergy = meanAbs(monoRegion)
  const useKick = fullEnergy > 0 && kickEnergy / fullEnergy > 0.18
  return { firstBeatMs: Math.max(0, firstBeatMs), monoRegion, kickRegion, useKick }
}

/** Kick first; full band when the kick path finds nothing. */
function* detectCore(
  p: Prepared,
  sr: number,
): Generator<void, { vote: TempoVote; path: 'kick' | 'full' } | null, void> {
  if (p.useKick) {
    const v = yield* estimateTempo(p.kickRegion, sr)
    if (v && v.confidence > 0) return { vote: v, path: 'kick' }
  }
  const v = yield* estimateTempo(p.monoRegion, sr)
  return v ? { vote: v, path: 'full' } : null
}

function toResult(
  p: Prepared,
  r: { vote: TempoVote; path: 'kick' | 'full' },
): TempoResult {
  return {
    bpm: r.vote.bpm,
    firstBeatMs: p.firstBeatMs,
    beatOffsetMs: p.firstBeatMs,
    confidence: Math.min(1, Math.max(0, r.vote.confidence)),
    path: r.path,
  }
}

/** Mean absolute amplitude — used to decide kick vs full fallback. */
function meanAbs(samples: Float32Array): number {
  let s = 0
  for (let i = 0; i < samples.length; i++) s += Math.abs(samples[i]!)
  return s / Math.max(1, samples.length)
}

async function yieldToUi(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0))
}

/**
 * Detect tempo (kick-band preferred) and sound-start as firstBeatMs.
 * Analyzes from sound start to mid-track (duration/2).
 */
export async function detectTempoFromAudioBufferAsync(
  buffer: AudioBuffer,
  opts?: {
    beatsPerBar?: number
    onProgress?: (p: DetectProgress) => void
  },
): Promise<TempoResult | null> {
  const onProgress = opts?.onProgress
  onProgress?.({ phase: 'Поиск начала звука…', current: 0, total: 4 })
  await yieldToUi()
  const p = prepareRegion(buffer)
  if (!p) return null

  onProgress?.({ phase: 'Фильтр бочки…', current: 1, total: 4 })
  await yieldToUi()
  const phase = p.useKick ? 'Темп по бочке…' : 'Темп (полный сигнал)…'
  onProgress?.({ phase, current: 2, total: 4 })
  const gen = detectCore(p, buffer.sampleRate)
  let step = gen.next()
  while (!step.done) {
    await yieldToUi()
    step = gen.next()
  }
  onProgress?.({ phase: 'Готово', current: 4, total: 4 })
  return step.value ? toResult(p, step.value) : null
}

/** Sync wrapper for save-path / tests. */
export function detectTempoFromAudioBuffer(
  buffer: AudioBuffer,
  _opts?: { beatsPerBar?: number },
): TempoResult | null {
  const p = prepareRegion(buffer)
  if (!p) return null
  const gen = detectCore(p, buffer.sampleRate)
  let step = gen.next()
  while (!step.done) step = gen.next()
  return step.value ? toResult(p, step.value) : null
}

/** Build a synthetic click-track AudioBuffer for tests. */
export function synthesizeClickTrack(
  ctx: BaseAudioContext,
  bpm: number,
  durationSec: number,
  opts?: {
    offsetMs?: number
    leadingSilenceMs?: number
    beatsPerBar?: number
    leadingNoiseAmp?: number
  },
): AudioBuffer {
  const sr = ctx.sampleRate
  const frames = Math.floor(durationSec * sr)
  const buf = ctx.createBuffer(1, frames, sr)
  const data = buf.getChannelData(0)
  const interval = 60 / bpm
  const offsetSec = (opts?.leadingSilenceMs ?? opts?.offsetMs ?? 0) / 1000
  const bpb = opts?.beatsPerBar ?? 4
  const noiseAmp = opts?.leadingNoiseAmp ?? 0

  if (noiseAmp > 0) {
    const noiseEnd = Math.min(frames, Math.floor((offsetSec + 0.05) * sr))
    for (let i = 0; i < noiseEnd; i++) {
      data[i]! += (Math.random() * 2 - 1) * noiseAmp
    }
  }

  let beat = 0
  for (let t = offsetSec; t < durationSec; t += interval) {
    const i = Math.floor(t * sr)
    if (i < 0 || i >= frames) {
      beat++
      continue
    }
    const accent = beat % bpb === 0
    const amp = accent ? 1 : 0.55
    const clickLen = Math.floor(0.01 * sr)
    for (let k = 0; k < clickLen && i + k < frames; k++) {
      const env = 1 - k / clickLen
      data[i + k]! += amp * env * Math.sin((2 * Math.PI * (accent ? 2000 : 1200) * k) / sr)
    }
    beat++
  }
  return buf
}

/**
 * Rock-like mix: kick (60 Hz), snare noise, hi-hat, guitar noise bed.
 * Kick is strong on every beat for tempo; snare on 2 and 4.
 */
export function synthesizeRockMix(
  ctx: BaseAudioContext,
  bpm: number,
  durationSec: number,
  opts?: { leadingSilenceMs?: number },
): AudioBuffer {
  const sr = ctx.sampleRate
  const frames = Math.floor(durationSec * sr)
  const buf = ctx.createBuffer(1, frames, sr)
  const data = buf.getChannelData(0)
  const interval = 60 / bpm
  const offsetSec = (opts?.leadingSilenceMs ?? 0) / 1000

  // Quiet guitar bed after sound starts
  for (let i = Math.floor(offsetSec * sr); i < frames; i++) {
    data[i]! += (Math.random() * 2 - 1) * 0.03
  }

  let beat = 0
  for (let t = offsetSec; t < durationSec; t += interval) {
    const i = Math.floor(t * sr)
    if (i < 0 || i >= frames) {
      beat++
      continue
    }
    // Kick: decaying 60 Hz sine (~40 ms)
    const kickLen = Math.floor(0.04 * sr)
    for (let k = 0; k < kickLen && i + k < frames; k++) {
      const env = Math.exp(-k / (0.015 * sr))
      data[i + k]! += 0.95 * env * Math.sin((2 * Math.PI * 60 * k) / sr)
    }
    // Snare on backbeats
    if (beat % 2 === 1) {
      const snLen = Math.floor(0.03 * sr)
      for (let k = 0; k < snLen && i + k < frames; k++) {
        const env = Math.exp(-k / (0.01 * sr))
        data[i + k]! += 0.35 * env * (Math.random() * 2 - 1)
      }
    }
    // Hi-hat every beat
    const hhLen = Math.floor(0.012 * sr)
    for (let k = 0; k < hhLen && i + k < frames; k++) {
      const env = Math.exp(-k / (0.004 * sr))
      data[i + k]! += 0.12 * env * (Math.random() * 2 - 1)
    }
    beat++
  }
  return buf
}

/**
 * Acoustic-like: mid/high plucks, no kick energy in 40–150 Hz.
 */
export function synthesizeAcousticPlucks(
  ctx: BaseAudioContext,
  bpm: number,
  durationSec: number,
  opts?: { leadingSilenceMs?: number },
): AudioBuffer {
  const sr = ctx.sampleRate
  const frames = Math.floor(durationSec * sr)
  const buf = ctx.createBuffer(1, frames, sr)
  const data = buf.getChannelData(0)
  const interval = 60 / bpm
  const offsetSec = (opts?.leadingSilenceMs ?? 0) / 1000
  let beat = 0
  for (let t = offsetSec; t < durationSec; t += interval) {
    const i = Math.floor(t * sr)
    if (i < 0 || i >= frames) {
      beat++
      continue
    }
    // Mid/high plucks well above the 40–150 Hz kick band
    const freq = beat % 2 === 0 ? 880 : 1174.7
    const len = Math.floor(0.08 * sr)
    for (let k = 0; k < len && i + k < frames; k++) {
      const env = Math.exp(-k / (0.025 * sr))
      const fund = Math.sin((2 * Math.PI * freq * k) / sr)
      const harm = 0.35 * Math.sin((2 * Math.PI * freq * 2 * k) / sr)
      data[i + k]! += 0.55 * env * (fund + harm)
    }
    beat++
  }
  return buf
}
