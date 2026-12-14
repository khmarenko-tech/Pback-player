// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

export type TempoResult = {
  bpm: number
  /**
   * Position of the first musical downbeat in the audio file (ms from start).
   * Leading silence/noise is skipped; grid phase is fitted to onsets.
   */
  firstBeatMs: number
  /** @deprecated alias of firstBeatMs for older call sites / backups */
  beatOffsetMs: number
  confidence: number
}

const MIN_BPM = 60
const MAX_BPM = 200
/** Analyze at most this many seconds to keep memory bounded on large WAVs. */
export const ANALYZE_SECONDS = 45

/** Downsample onset envelope to this rate for autocorrelation. */
const ENV_HZ = 200

/** RMS window for silence detection (seconds). */
const RMS_WIN_SEC = 0.02

function clampBpm(bpm: number): number {
  let v = bpm
  while (v < MIN_BPM) v *= 2
  while (v > MAX_BPM) v /= 2
  return Math.round(v * 10) / 10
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

/** Simple onset strength: half-wave rectified spectral-flux proxy via sample diff energy. */
function onsetEnvelope(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.max(1, Math.round(sampleRate / ENV_HZ))
  const n = Math.floor((samples.length - 1) / hop)
  const env = new Float32Array(Math.max(1, n))
  let prev = 0
  for (let i = 0; i < n; i++) {
    const idx = i * hop
    let e = 0
    const w = Math.min(hop, samples.length - idx)
    for (let j = 0; j < w; j++) {
      const s = samples[idx + j]!
      e += s * s
    }
    e = Math.sqrt(e / w)
    const flux = Math.max(0, e - prev)
    env[i] = flux
    prev = e
  }
  let max = 0
  for (let i = 0; i < env.length; i++) max = Math.max(max, env[i]!)
  if (max > 0) {
    for (let i = 0; i < env.length; i++) env[i]! /= max
  }
  return env
}

function autocorrelate(env: Float32Array, minLag: number, maxLag: number): Float32Array {
  const out = new Float32Array(maxLag + 1)
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0
    const n = env.length - lag
    if (n <= 0) break
    for (let i = 0; i < n; i++) sum += env[i]! * env[i + lag]!
    out[lag] = sum / n
  }
  return out
}

function pickBestLag(
  ac: Float32Array,
  minLag: number,
  maxLag: number,
): { lag: number; score: number } {
  let bestLag = minLag
  let best = -Infinity
  for (let lag = minLag; lag <= maxLag; lag++) {
    const v = ac[lag] ?? -Infinity
    const prev = ac[lag - 1] ?? v
    const next = ac[lag + 1] ?? v
    if (v >= prev && v >= next && v > best) {
      best = v
      bestLag = lag
    }
  }
  return { lag: bestLag, score: best }
}

/**
 * Prefer the BPM candidate that isn't a half/double error.
 * On accented click tracks, AC at 2×period (half BPM) can outrank the true period;
 * if a clear peak exists near half that lag, climb to the faster tempo.
 */
function resolveOctave(
  bpm: number,
  ac: Float32Array,
  envHz: number,
  minLag: number,
  maxLag: number,
): number {
  const lagOf = (b: number) => Math.round((60 / b) * envHz)
  const peakStrength = (lag: number): number => {
    if (lag < minLag || lag > maxLag || lag >= ac.length) return 0
    const v = ac[lag] ?? 0
    if (v <= 0) return 0
    let m = v
    if (lag - 1 >= 0) m = Math.max(m, ac[lag - 1] ?? 0)
    if (lag + 1 < ac.length) m = Math.max(m, ac[lag + 1] ?? 0)
    return m
  }

  let best = clampBpm(bpm)
  for (let i = 0; i < 2; i++) {
    const doubled = clampBpm(best * 2)
    if (doubled === best || doubled > MAX_BPM) break
    const sSlow = peakStrength(lagOf(best))
    const sFast = peakStrength(lagOf(doubled))
    if (sFast > 0 && sFast >= sSlow * 0.4) {
      best = doubled
    } else {
      break
    }
  }
  return best
}

/**
 * Find the first sample where RMS exceeds a fraction of the peak RMS
 * (leading silence / low noise trim).
 */
export function findSilenceEndSample(
  samples: Float32Array,
  sampleRate: number,
  opts?: { relativeThreshold?: number; absFloor?: number },
): number {
  const win = Math.max(1, Math.floor(sampleRate * RMS_WIN_SEC))
  const relative = opts?.relativeThreshold ?? 0.04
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
      // Refine inside the window: first sample above thr*0.7 of absolute peak sample
      const base = w * win
      let localPeak = 0
      for (let i = 0; i < win && base + i < samples.length; i++) {
        localPeak = Math.max(localPeak, Math.abs(samples[base + i]!))
      }
      const sampleThr = Math.max(localPeak * 0.25, absFloor)
      for (let i = 0; i < win && base + i < samples.length; i++) {
        if (Math.abs(samples[base + i]!) >= sampleThr) return base + i
      }
      return base
    }
  }
  return 0
}

function collectOnsetPeaks(env: Float32Array, minStrength = 0.15): number[] {
  const peaks: number[] = []
  for (let i = 1; i < env.length - 1; i++) {
    const v = env[i]!
    if (v >= minStrength && v >= env[i - 1]! && v >= env[i + 1]!) {
      peaks.push(i)
    }
  }
  return peaks
}

/**
 * Locate the first musical downbeat:
 * 1) anchor on the first strong onset after leading silence
 * 2) refine by testing shifts of 0..beatsPerBar-1 beats so bar-1 grid
 *    best matches later onsets — but keep the chosen hit near that first onset
 *    (never jump a full bar later when an earlier strong hit exists).
 */
export function fitFirstBeatMs(
  env: Float32Array,
  envHz: number,
  bpm: number,
  beatsPerBar: number,
  /** Absolute ms from file start corresponding to env[0]. */
  envOriginMs: number,
  /** Absolute ms of silence end (file timeline). */
  silenceEndMs: number,
): number {
  const period = (60 / bpm) * envHz
  const bpb = Math.max(1, beatsPerBar)
  const barPeriod = period * bpb
  if (period < 1.5 || env.length < period * 4) {
    return Math.max(0, Math.round(silenceEndMs))
  }

  const silenceEnv = Math.max(
    0,
    Math.floor(((silenceEndMs - envOriginMs) / 1000) * envHz),
  )
  const peaks = collectOnsetPeaks(env, 0.12)
  const peaksAfter = peaks.filter((p) => p >= silenceEnv - 2)

  // First strong onset after silence (or local max in a short search window)
  let firstPeak = peaksAfter[0]
  if (firstPeak == null) {
    const searchTo = Math.min(env.length, silenceEnv + Math.ceil(period * 4))
    let bestI = silenceEnv
    let bestV = -Infinity
    for (let i = silenceEnv; i < searchTo; i++) {
      if (env[i]! > bestV) {
        bestV = env[i]!
        bestI = i
      }
    }
    firstPeak = bestI
  }

  const energyAt = (t: number): number => {
    const i = Math.round(t)
    if (i < 0 || i >= env.length) return 0
    let v = env[i]!
    if (i > 0) v = Math.max(v, env[i - 1]!)
    if (i + 1 < env.length) v = Math.max(v, env[i + 1]!)
    return v
  }

  // Among candidates firstPeak - k*period (k = 0..bpb-1) that stay at/after silence,
  // pick the one whose bar grid (every barPeriod) best matches onset energy.
  // Prefer earlier candidates when scores are close so we don't skip the true first hit.
  let bestIdx = firstPeak
  let bestScore = -Infinity
  for (let k = 0; k < bpb; k++) {
    const candidate = firstPeak - k * period
    if (candidate < silenceEnv - period * 0.25) continue
    let score = 0
    let n = 0
    for (let t = candidate; t < env.length && n < 32; t += barPeriod) {
      score += energyAt(t)
      n++
    }
    if (n > 0) score /= n
    // Slight preference for earlier (smaller) candidates
    score += (bpb - k) * 0.02
    if (score > bestScore) {
      bestScore = score
      bestIdx = candidate
    }
  }

  // Fine snap to nearest peak within ±1/4 beat
  const snapRad = period * 0.25
  let snapped = bestIdx
  let snapDist = snapRad
  for (const p of peaksAfter) {
    const d = Math.abs(p - bestIdx)
    if (d <= snapDist) {
      snapDist = d
      snapped = p
    }
  }
  // Also allow snapping to the raw firstPeak if still within half a beat
  if (Math.abs(firstPeak - bestIdx) <= period * 0.5) {
    // Prefer the actual first onset when the chosen bar-phase candidate is the same beat
    if (Math.abs(firstPeak - bestIdx) < period * 0.15) snapped = firstPeak
  }

  const ms = envOriginMs + (snapped / envHz) * 1000
  return Math.max(0, Math.round(ms))
}

/**
 * Detect tempo and first musical downbeat from an AudioBuffer.
 * Uses a mono mix of up to ANALYZE_SECONDS; leading silence is trimmed via RMS.
 */
export function detectTempoFromAudioBuffer(
  buffer: AudioBuffer,
  opts?: { beatsPerBar?: number },
): TempoResult | null {
  const sr = buffer.sampleRate
  const total = buffer.length
  if (total < sr * 2) return null

  const analyzeLen = Math.min(total, Math.floor(ANALYZE_SECONDS * sr))
  const monoFull = mixMono(buffer, 0, analyzeLen)
  const silenceSample = findSilenceEndSample(monoFull, sr)
  const silenceEndMs = (silenceSample / sr) * 1000

  // Analyze from a bit before silence end so first hit is included
  const leadPad = Math.floor(sr * 0.05)
  const start = Math.max(0, silenceSample - leadPad)
  const maxLen = Math.min(total - start, Math.floor(ANALYZE_SECONDS * sr))
  if (maxLen < sr * 2) return null

  const mono = start === 0 ? monoFull.subarray(0, maxLen) : mixMono(buffer, start, maxLen)
  const env = onsetEnvelope(mono, sr)
  const minLag = Math.floor((60 / MAX_BPM) * ENV_HZ)
  const maxLag = Math.ceil((60 / MIN_BPM) * ENV_HZ)
  const ac = autocorrelate(env, minLag, maxLag)
  const { lag, score } = pickBestLag(ac, minLag, maxLag)
  if (!(score > 0) || lag <= 0) return null

  let bpm = clampBpm(60 / (lag / ENV_HZ))
  bpm = resolveOctave(bpm, ac, ENV_HZ, minLag, maxLag)
  const roundedBpm = Math.round(bpm)
  const beatsPerBar = opts?.beatsPerBar ?? 4
  const envOriginMs = (start / sr) * 1000
  const firstBeatMs = fitFirstBeatMs(
    env,
    ENV_HZ,
    roundedBpm,
    beatsPerBar,
    envOriginMs,
    silenceEndMs,
  )

  return {
    bpm: roundedBpm,
    firstBeatMs,
    beatOffsetMs: firstBeatMs,
    confidence: Math.min(1, Math.max(0, score)),
  }
}

/** Build a synthetic click-track AudioBuffer for tests. */
export function synthesizeClickTrack(
  ctx: BaseAudioContext,
  bpm: number,
  durationSec: number,
  opts?: {
    /** Silence/noise before the first click (ms). */
    offsetMs?: number
    /** Alias of offsetMs — leading silence before first downbeat. */
    leadingSilenceMs?: number
    beatsPerBar?: number
    /** Add low-level noise in the leading region (and optionally throughout). */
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
