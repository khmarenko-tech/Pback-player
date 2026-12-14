// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

export type TempoResult = {
  bpm: number
  /** First-beat offset from the start of the analyzed buffer (ms). */
  beatOffsetMs: number
  confidence: number
}

const MIN_BPM = 60
const MAX_BPM = 200
/** Analyze at most this many seconds to keep memory bounded on large WAVs. */
export const ANALYZE_SECONDS = 45

/** Downsample onset envelope to this rate for autocorrelation. */
const ENV_HZ = 200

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
    // Local energy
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
  // Normalize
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
    // Prefer clear peaks vs neighbors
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
    // Use max in ±1 around lag so slight mis-rounding still counts
    let m = v
    if (lag - 1 >= 0) m = Math.max(m, ac[lag - 1] ?? 0)
    if (lag + 1 < ac.length) m = Math.max(m, ac[lag + 1] ?? 0)
    return m
  }

  let best = clampBpm(bpm)
  // Climb while the half-period still looks like a real onset grid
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

function estimateBeatOffsetMs(
  env: Float32Array,
  envHz: number,
  bpm: number,
): number {
  const period = (60 / bpm) * envHz
  if (period < 2) return 0
  // Search first ~4 beats for the strongest onset, then snap to grid phase
  const search = Math.min(env.length, Math.floor(period * 4))
  let bestIdx = 0
  let best = -Infinity
  for (let i = 0; i < search; i++) {
    if (env[i]! > best) {
      best = env[i]!
      bestIdx = i
    }
  }
  // Phase = position within the beat period
  const phase = bestIdx % period
  return Math.round((phase / envHz) * 1000)
}

/**
 * Detect tempo from an AudioBuffer. Uses a mono mix of up to ANALYZE_SECONDS
 * starting after a short lead-in skip of silence-ish start.
 */
export function detectTempoFromAudioBuffer(buffer: AudioBuffer): TempoResult | null {
  const sr = buffer.sampleRate
  const total = buffer.length
  if (total < sr * 2) return null

  // Skip very quiet start (up to 2s)
  let start = 0
  const probe = Math.min(total, Math.floor(sr * 2))
  const monoProbe = mixMono(buffer, 0, probe)
  let peak = 0
  for (let i = 0; i < monoProbe.length; i++) peak = Math.max(peak, Math.abs(monoProbe[i]!))
  if (peak > 0) {
    const thr = peak * 0.05
    for (let i = 0; i < monoProbe.length; i++) {
      if (Math.abs(monoProbe[i]!) >= thr) {
        start = i
        break
      }
    }
  }

  const maxLen = Math.min(total - start, Math.floor(ANALYZE_SECONDS * sr))
  if (maxLen < sr * 2) return null
  const mono = mixMono(buffer, start, maxLen)
  const env = onsetEnvelope(mono, sr)
  const minLag = Math.floor((60 / MAX_BPM) * ENV_HZ)
  const maxLag = Math.ceil((60 / MIN_BPM) * ENV_HZ)
  const ac = autocorrelate(env, minLag, maxLag)
  const { lag, score } = pickBestLag(ac, minLag, maxLag)
  if (!(score > 0) || lag <= 0) return null

  let bpm = clampBpm(60 / (lag / ENV_HZ))
  bpm = resolveOctave(bpm, ac, ENV_HZ, minLag, maxLag)
  const beatOffsetMs = estimateBeatOffsetMs(env, ENV_HZ, bpm) + Math.round((start / sr) * 1000)

  return {
    bpm: Math.round(bpm),
    beatOffsetMs: Math.max(0, beatOffsetMs),
    confidence: Math.min(1, Math.max(0, score)),
  }
}

/** Build a synthetic click-track AudioBuffer for tests (OfflineAudioContext or manual). */
export function synthesizeClickTrack(
  ctx: BaseAudioContext,
  bpm: number,
  durationSec: number,
  opts?: { offsetMs?: number; beatsPerBar?: number },
): AudioBuffer {
  const sr = ctx.sampleRate
  const frames = Math.floor(durationSec * sr)
  const buf = ctx.createBuffer(1, frames, sr)
  const data = buf.getChannelData(0)
  const interval = 60 / bpm
  const offsetSec = (opts?.offsetMs ?? 0) / 1000
  const bpb = opts?.beatsPerBar ?? 4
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
