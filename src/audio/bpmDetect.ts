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
 * Historic bug (1.6.7): many tracks reported ~197 BPM.
 * That is lag≈61 at ENV_HZ=200 → 60/(61/200)≈196.7 — a false peak on the
 * short-lag (max-BPM) edge of the autocorrelation search, not a real tempo.
 * We now ignore edge lags and prefer mid-range scores.
 */

const MIN_BPM = 70
const MAX_BPM = 200
const PREFER_MIN = 80
const PREFER_MAX = 180
const ENV_HZ = 200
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

/** Onset strength: energy flux. */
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

/**
 * Pick best lag, skipping the short-lag edge that produced the ~197 BPM artifact.
 */
function pickBestLag(
  ac: Float32Array,
  minLag: number,
  maxLag: number,
): { lag: number; score: number } {
  // Ignore the first few lags above minLag — boundary false peaks (~197 BPM)
  const edgeGuard = Math.max(3, Math.floor((maxLag - minLag) * 0.02))
  const lo = minLag + edgeGuard
  const hi = maxLag - 1
  let bestLag = lo
  let best = -Infinity
  for (let lag = lo; lag <= hi; lag++) {
    const v = ac[lag] ?? -Infinity
    const prev = ac[lag - 1] ?? v
    const next = ac[lag + 1] ?? v
    if (v >= prev && v >= next && v > best) {
      // Soft mid-tempo preference via lag→bpm
      const bpm = 60 / (lag / ENV_HZ)
      const prefer = bpm >= PREFER_MIN && bpm <= PREFER_MAX ? 1.08 : 1
      const score = v * prefer
      if (score > best) {
        best = score
        bestLag = lag
      }
    }
  }
  return { lag: bestLag, score: best === -Infinity ? 0 : best }
}

function resolveOctave(
  bpm: number,
  ac: Float32Array,
  envHz: number,
  minLag: number,
  maxLag: number,
): number {
  const lagOf = (b: number) => Math.round((60 / b) * envHz)
  const peakStrength = (lag: number): number => {
    if (lag < minLag + 2 || lag > maxLag || lag >= ac.length) return 0
    const v = ac[lag] ?? 0
    if (v <= 0) return 0
    let m = v
    if (lag - 1 >= 0) m = Math.max(m, ac[lag - 1] ?? 0)
    if (lag + 1 < ac.length) m = Math.max(m, ac[lag + 1] ?? 0)
    return m
  }

  let best = clampBpm(bpm)
  // Climb half → double when a faster-grid peak exists (don't leave 160 as 80)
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

  const cands = [best, clampBpm(best * 2), clampBpm(best / 2)].filter(
    (b, i, a) => a.indexOf(b) === i && b >= MIN_BPM && b <= MAX_BPM,
  )
  let pick = best
  let pickScore = -Infinity
  for (const c of cands) {
    const s = peakStrength(lagOf(c))
    // Prefer 80–180 so rock 160–165 stays, but don't crush genuine fast tempos
    const prefer = c >= PREFER_MIN && c <= PREFER_MAX ? 1.06 : 1
    const stick = c === best ? 1.04 : 1
    const score = s * prefer * stick
    if (score > pickScore) {
      pickScore = score
      pick = c
    }
  }
  return pick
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

type WindowVote = { bpm: number; score: number }

function analyzeWindow(monoOrKick: Float32Array, sampleRate: number): WindowVote | null {
  if (monoOrKick.length < sampleRate * 2) return null
  const env = onsetEnvelope(monoOrKick, sampleRate)
  const minLag = Math.floor((60 / MAX_BPM) * ENV_HZ)
  const maxLag = Math.ceil((60 / MIN_BPM) * ENV_HZ)
  if (env.length < maxLag + 8) return null
  const ac = autocorrelate(env, minLag, maxLag)
  const { lag, score } = pickBestLag(ac, minLag, maxLag)
  if (!(score > 0) || lag <= 0) return null
  let bpm = clampBpm(60 / (lag / ENV_HZ))
  bpm = resolveOctave(bpm, ac, ENV_HZ, minLag, maxLag)
  return { bpm, score }
}

/** Mean absolute amplitude — used to decide kick vs full fallback. */
function meanAbs(samples: Float32Array): number {
  let s = 0
  for (let i = 0; i < samples.length; i++) s += Math.abs(samples[i]!)
  return s / Math.max(1, samples.length)
}

function voteBpm(votes: WindowVote[]): { bpm: number; confidence: number } | null {
  if (!votes.length) return null
  const foldKey = (b: number): number => {
    let x = clampBpm(b)
    // Climb half-tempo into preferred band; never force 160–180 down to ~80–90
    while (x < PREFER_MIN && x * 2 <= MAX_BPM) x *= 2
    return roundBpm(x)
  }
  const buckets = new Map<number, { weight: number; sum: number }>()
  for (const v of votes) {
    const key = foldKey(v.bpm)
    const cur = buckets.get(key) ?? { weight: 0, sum: 0 }
    cur.weight += v.score
    cur.sum += key * v.score
    buckets.set(key, cur)
  }
  let bestKey = foldKey(votes[0]!.bpm)
  let bestWeight = -Infinity
  for (const [key, b] of buckets) {
    const prefer = key >= PREFER_MIN && key <= PREFER_MAX ? 1.06 : 1
    const w = b.weight * prefer
    if (w > bestWeight) {
      bestWeight = w
      bestKey = key
    }
  }
  const winner = buckets.get(bestKey)!
  return { bpm: roundBpm(winner.sum / winner.weight), confidence: bestWeight }
}

function windowStarts(soundStart: number, analyzeEnd: number, winSamples: number): number[] {
  const span = analyzeEnd - soundStart
  if (span < winSamples) return [soundStart]
  const starts = [soundStart]
  const mid = soundStart + Math.floor((span - winSamples) / 2)
  const late = Math.max(soundStart, analyzeEnd - winSamples)
  if (Math.abs(mid - soundStart) > winSamples * 0.25) starts.push(mid)
  if (Math.abs(late - soundStart) > winSamples * 0.25 && Math.abs(late - mid) > winSamples * 0.25) {
    starts.push(late)
  }
  return starts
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
  const sr = buffer.sampleRate
  const total = buffer.length
  if (total < sr * 2) return null

  const onProgress = opts?.onProgress
  onProgress?.({ phase: 'Поиск начала звука…', current: 0, total: 4 })
  await yieldToUi()

  // Probe opening for silence end (firstBeat = sound start)
  const probeLen = Math.min(total, Math.floor(30 * sr))
  const monoProbe = mixMono(buffer, 0, probeLen)
  const silenceSample = findSilenceEndSample(monoProbe, sr)
  const firstBeatMs = Math.round((silenceSample / sr) * 1000)

  // Analyze from sound start to mid-track
  const analyzeEnd = Math.min(total, Math.floor((total / 2)))
  if (analyzeEnd - silenceSample < sr * 4) {
    // Very short — fall back to whatever we have after silence
    if (total - silenceSample < sr * 2) return null
  }
  const regionEnd = Math.max(silenceSample + Math.floor(sr * 8), analyzeEnd)
  const end = Math.min(total, regionEnd)
  const soundStart = Math.min(silenceSample, Math.max(0, end - Math.floor(sr * 4)))

  onProgress?.({ phase: 'Фильтр бочки…', current: 1, total: 4 })
  await yieldToUi()

  const regionLen = end - soundStart
  const monoRegion = mixMono(buffer, soundStart, regionLen)
  const kickRegion = bandpassKick(monoRegion, sr)
  const kickEnergy = meanAbs(kickRegion)
  const fullEnergy = meanAbs(monoRegion)
  // If kick band is weak vs full signal → acoustic / no kick (fallback)
  const useKick = fullEnergy > 0 && kickEnergy / fullEnergy > 0.18

  onProgress?.({ phase: useKick ? 'Темп по бочке…' : 'Темп (полный сигнал)…', current: 2, total: 4 })
  await yieldToUi()

  const winSamples = Math.floor(WINDOW_SEC * sr)
  const starts = windowStarts(0, regionLen, winSamples)
  const source = useKick ? kickRegion : monoRegion
  const votes: WindowVote[] = []
  for (let i = 0; i < starts.length; i++) {
    const st = starts[i]!
    const len = Math.min(winSamples, regionLen - st)
    if (len < sr * 2) continue
    const slice = source.subarray(st, st + len)
    // Copy slice — subarray may be a view; onset env is fine on view
    const vote = analyzeWindow(slice, sr)
    if (vote) votes.push(vote)
    onProgress?.({
      phase: useKick ? 'Темп по бочке…' : 'Темп (полный сигнал)…',
      current: 2,
      total: 4,
    })
    await yieldToUi()
  }

  // Fallback if kick path produced nothing useful
  let path: 'kick' | 'full' = useKick ? 'kick' : 'full'
  let voted = voteBpm(votes)
  if ((!voted || voted.confidence <= 0) && useKick) {
    path = 'full'
    onProgress?.({ phase: 'Запасной путь (полный сигнал)…', current: 3, total: 4 })
    await yieldToUi()
    votes.length = 0
    for (const st of starts) {
      const len = Math.min(winSamples, regionLen - st)
      if (len < sr * 2) continue
      const vote = analyzeWindow(monoRegion.subarray(st, st + len), sr)
      if (vote) votes.push(vote)
      await yieldToUi()
    }
    voted = voteBpm(votes)
  }

  onProgress?.({ phase: 'Готово', current: 4, total: 4 })
  if (!voted) return null

  return {
    bpm: voted.bpm,
    firstBeatMs: Math.max(0, firstBeatMs),
    beatOffsetMs: Math.max(0, firstBeatMs),
    confidence: Math.min(1, Math.max(0, voted.confidence)),
    path,
  }
}

/** Sync wrapper for save-path / tests. */
export function detectTempoFromAudioBuffer(
  buffer: AudioBuffer,
  opts?: { beatsPerBar?: number },
): TempoResult | null {
  // Run the async algorithm without yielding (busy-loop style via deasync not available).
  // For sync callers we inline a blocking version of the same logic.
  return detectTempoSync(buffer, opts)
}

function detectTempoSync(
  buffer: AudioBuffer,
  _opts?: { beatsPerBar?: number },
): TempoResult | null {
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
  const kickEnergy = meanAbs(kickRegion)
  const fullEnergy = meanAbs(monoRegion)
  const useKick = fullEnergy > 0 && kickEnergy / fullEnergy > 0.18

  const winSamples = Math.floor(WINDOW_SEC * sr)
  const starts = windowStarts(0, regionLen, winSamples)

  const run = (src: Float32Array): WindowVote[] => {
    const votes: WindowVote[] = []
    for (const st of starts) {
      const len = Math.min(winSamples, regionLen - st)
      if (len < sr * 2) continue
      const vote = analyzeWindow(src.subarray(st, st + len), sr)
      if (vote) votes.push(vote)
    }
    return votes
  }

  let path: 'kick' | 'full' = useKick ? 'kick' : 'full'
  let votes = run(useKick ? kickRegion : monoRegion)
  let voted = voteBpm(votes)
  if ((!voted || voted.confidence <= 0) && useKick) {
    path = 'full'
    votes = run(monoRegion)
    voted = voteBpm(votes)
  }
  if (!voted) return null

  return {
    bpm: voted.bpm,
    firstBeatMs: Math.max(0, firstBeatMs),
    beatOffsetMs: Math.max(0, firstBeatMs),
    confidence: Math.min(1, Math.max(0, voted.confidence)),
    path,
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
