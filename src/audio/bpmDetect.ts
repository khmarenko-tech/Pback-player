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

/** Hard search range for tempo candidates. */
const MIN_BPM = 70
const MAX_BPM = 180
/** Soft preference band for octave / window voting. */
const PREFER_MIN = 80
const PREFER_MAX = 160

/** Max seconds of audio to pull for analysis (bounded memory). */
export const ANALYZE_SECONDS = 90
/** Per-window length for multi-window autocorrelation. */
const WINDOW_SEC = 12
/** Downsample onset envelope to this rate for autocorrelation. */
const ENV_HZ = 200
/** RMS window for silence detection (seconds). */
const RMS_WIN_SEC = 0.02

function clampBpm(bpm: number): number {
  let v = bpm
  while (v < MIN_BPM && v > 0) v *= 2
  while (v > MAX_BPM) v /= 2
  return v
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

/**
 * Cheap bass emphasis (kick / low energy) before onset flux:
 * one-pole low-pass ~150 Hz blended with full-band.
 */
function bassEmphasize(samples: Float32Array, sampleRate: number): Float32Array {
  const out = new Float32Array(samples.length)
  const rc = 1 / (2 * Math.PI * 150)
  const dt = 1 / sampleRate
  const a = dt / (rc + dt)
  let lp = 0
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!
    lp += a * (x - lp)
    // 70% bass + 30% full → keep some hi-hat energy for click tracks
    out[i] = lp * 0.7 + x * 0.3
  }
  return out
}

/** Onset strength: energy flux on bass-emphasized signal. */
function onsetEnvelope(samples: Float32Array, sampleRate: number): Float32Array {
  const bass = bassEmphasize(samples, sampleRate)
  const hop = Math.max(1, Math.round(sampleRate / ENV_HZ))
  const n = Math.floor((bass.length - 1) / hop)
  const env = new Float32Array(Math.max(1, n))
  let prev = 0
  for (let i = 0; i < n; i++) {
    const idx = i * hop
    let e = 0
    const w = Math.min(hop, bass.length - idx)
    for (let j = 0; j < w; j++) {
      const s = bass[idx + j]!
      e += s * s
    }
    e = Math.sqrt(e / w)
    env[i] = Math.max(0, e - prev)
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
 * Prefer the BPM candidate that isn't a half/double error, with mid-range bias.
 * On clean pulses AC(2×period) often beats AC(period) — climb when the faster
 * lag still has a real peak (≥40% of the slow peak).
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
    // Climb aggressively when a faster-grid peak exists
    if (sFast > 0 && sFast >= sSlow * 0.4) {
      best = doubled
    } else {
      break
    }
  }

  // Final pick among octave family with soft mid-tempo preference
  const cands = [best, clampBpm(best * 2), clampBpm(best / 2)].filter(
    (b, i, a) => a.indexOf(b) === i && b >= MIN_BPM && b <= MAX_BPM,
  )
  let pick = best
  let pickScore = -Infinity
  for (const c of cands) {
    const s = peakStrength(lagOf(c))
    const prefer = c >= PREFER_MIN && c <= PREFER_MAX ? 1.08 : 1
    // Prefer the climbed value slightly so mid-band bias can't undo it
    const stick = c === best ? 1.05 : 1
    const score = s * prefer * stick
    if (score > pickScore) {
      pickScore = score
      pick = c
    }
  }
  return pick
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
 * Locate the first musical downbeat after leading silence.
 */
export function fitFirstBeatMs(
  env: Float32Array,
  envHz: number,
  bpm: number,
  beatsPerBar: number,
  envOriginMs: number,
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
    score += (bpb - k) * 0.02
    if (score > bestScore) {
      bestScore = score
      bestIdx = candidate
    }
  }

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
  if (Math.abs(firstPeak - bestIdx) < period * 0.15) snapped = firstPeak

  const ms = envOriginMs + (snapped / envHz) * 1000
  return Math.max(0, Math.round(ms))
}

type WindowVote = { bpm: number; score: number }

function analyzeWindow(
  mono: Float32Array,
  sampleRate: number,
): WindowVote | null {
  if (mono.length < sampleRate * 2) return null
  const env = onsetEnvelope(mono, sampleRate)
  const minLag = Math.floor((60 / MAX_BPM) * ENV_HZ)
  const maxLag = Math.ceil((60 / MIN_BPM) * ENV_HZ)
  const ac = autocorrelate(env, minLag, maxLag)
  const { lag, score } = pickBestLag(ac, minLag, maxLag)
  if (!(score > 0) || lag <= 0) return null
  let bpm = clampBpm(60 / (lag / ENV_HZ))
  bpm = resolveOctave(bpm, ac, ENV_HZ, minLag, maxLag)
  const prefer =
    bpm >= PREFER_MIN && bpm <= PREFER_MAX ? 1.1 : 1
  return { bpm, score: score * prefer }
}

/**
 * Detect tempo and first musical downbeat from an AudioBuffer.
 * Uses bass-weighted onset flux + multi-window autocorrelation (start / mid / late).
 */
export function detectTempoFromAudioBuffer(
  buffer: AudioBuffer,
  opts?: { beatsPerBar?: number },
): TempoResult | null {
  const sr = buffer.sampleRate
  const total = buffer.length
  if (total < sr * 2) return null

  // Silence probe on the opening stretch
  const probeLen = Math.min(total, Math.floor(Math.min(ANALYZE_SECONDS, 30) * sr))
  const monoProbe = mixMono(buffer, 0, probeLen)
  const silenceSample = findSilenceEndSample(monoProbe, sr)
  const silenceEndMs = (silenceSample / sr) * 1000

  const winSamples = Math.floor(WINDOW_SEC * sr)
  const analyzable = Math.min(total, Math.floor(ANALYZE_SECONDS * sr))
  // Window starts: after silence, mid of analyzable region, late region
  const starts: number[] = []
  const afterSilence = Math.max(0, silenceSample)
  starts.push(afterSilence)
  if (analyzable > winSamples * 2) {
    starts.push(Math.floor((analyzable - winSamples) / 2))
    starts.push(Math.max(0, analyzable - winSamples))
  } else if (analyzable > winSamples * 1.3) {
    starts.push(Math.max(0, analyzable - winSamples))
  }

  const votes: WindowVote[] = []
  for (const start of starts) {
    const len = Math.min(winSamples, total - start)
    if (len < sr * 2) continue
    const mono = mixMono(buffer, start, len)
    const vote = analyzeWindow(mono, sr)
    if (vote) votes.push(vote)
  }
  if (!votes.length) return null

  // Cluster votes by rounded BPM; fold half/double into the preferred octave
  const buckets = new Map<number, { weight: number; sum: number; n: number }>()
  const foldKey = (b: number): number => {
    let x = clampBpm(b)
    // Climb half-tempo into the preferred band; do not force fast tempos down
    while (x < PREFER_MIN && x * 2 <= MAX_BPM) x *= 2
    return roundBpm(x)
  }
  for (const v of votes) {
    const key = foldKey(v.bpm)
    const cur = buckets.get(key) ?? { weight: 0, sum: 0, n: 0 }
    cur.weight += v.score
    cur.sum += key * v.score
    cur.n += 1
    buckets.set(key, cur)
  }
  let bestKey = foldKey(votes[0]!.bpm)
  let bestWeight = -Infinity
  for (const [key, b] of buckets) {
    const prefer = key >= PREFER_MIN && key <= PREFER_MAX ? 1.08 : 1
    const w = b.weight * prefer
    if (w > bestWeight) {
      bestWeight = w
      bestKey = key
    }
  }
  const winner = buckets.get(bestKey)!
  const bpm = roundBpm(winner.sum / winner.weight)

  // First-beat from the opening window (after silence)
  const leadPad = Math.floor(sr * 0.05)
  const fbStart = Math.max(0, silenceSample - leadPad)
  const fbLen = Math.min(total - fbStart, Math.floor(Math.min(45, ANALYZE_SECONDS) * sr))
  if (fbLen < sr * 2) {
    return {
      bpm,
      firstBeatMs: Math.max(0, Math.round(silenceEndMs)),
      beatOffsetMs: Math.max(0, Math.round(silenceEndMs)),
      confidence: Math.min(1, Math.max(0, bestWeight)),
    }
  }
  const fbMono = mixMono(buffer, fbStart, fbLen)
  const env = onsetEnvelope(fbMono, sr)
  const beatsPerBar = opts?.beatsPerBar ?? 4
  const firstBeatMs = fitFirstBeatMs(
    env,
    ENV_HZ,
    bpm,
    beatsPerBar,
    (fbStart / sr) * 1000,
    silenceEndMs,
  )

  return {
    bpm,
    firstBeatMs,
    beatOffsetMs: firstBeatMs,
    confidence: Math.min(1, Math.max(0, bestWeight)),
  }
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
