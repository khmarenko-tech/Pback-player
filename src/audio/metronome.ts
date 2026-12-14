// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import type { TimeSignature } from './types'

export type MetronomeClick = {
  /** Absolute AudioContext time */
  when: number
  accent: boolean
}

/**
 * Beat interval in seconds for a given BPM and time-signature denominator.
 * For 4/4 and 3/4 the beat is a quarter note; for 6/8 we treat the beat as an eighth
 * (pulse = BPM as eighth-notes feel is unusual — we use BPM as the pulse rate the user set).
 * Convention: BPM always means pulses per minute for the metronome click.
 */
export function beatIntervalSec(bpm: number): number {
  return 60 / Math.max(30, Math.min(300, bpm))
}

export function barDurationSec(bpm: number, ts: TimeSignature): number {
  return beatIntervalSec(bpm) * Math.max(1, ts.numerator)
}

export function countInDurationSec(
  bpm: number,
  bars: number,
  ts: TimeSignature,
): number {
  if (bars <= 0) return 0
  return barDurationSec(bpm, ts) * bars
}

/**
 * Schedule metronome click times from `startAt` for `durationSec` of musical time,
 * optionally preceded by `countInBars`.
 *
 * Beat 1 (accent) aligns with `startAt + countInDuration` + phase, where phase is
 * chosen so that when the track's first beat (at beatOffsetMs into the file) plays,
 * it coincides with an accent. For count-in, accents fall on bar starts before the track.
 */
export function planMetronomeClicks(opts: {
  startAt: number
  bpm: number
  timeSignature: TimeSignature
  countInBars: number
  /** How long the audio plays after count-in (seconds). */
  trackDurationSec: number
  /**
   * Track-relative time (sec) of the first musical beat.
   * Metronome accents during the track land on beatOffset + n*bar.
   */
  beatOffsetSec: number
  /** Continue clicks through the whole track (mono+metronome mode). */
  throughTrack: boolean
}): MetronomeClick[] {
  const {
    startAt,
    bpm,
    timeSignature: ts,
    countInBars,
    trackDurationSec,
    beatOffsetSec,
    throughTrack,
  } = opts
  const interval = beatIntervalSec(bpm)
  const barSec = barDurationSec(bpm, ts)
  const countInSec = countInDurationSec(bpm, countInBars, ts)
  const trackStart = startAt + countInSec
  const clicks: MetronomeClick[] = []

  // Count-in: bars immediately before trackStart, accent on each bar's beat 1
  if (countInBars > 0) {
    const countInStart = startAt
    const totalBeats = countInBars * ts.numerator
    for (let b = 0; b < totalBeats; b++) {
      const when = countInStart + b * interval
      if (when >= trackStart - 1e-6) break
      clicks.push({ when, accent: b % ts.numerator === 0 })
    }
  }

  if (!throughTrack || trackDurationSec <= 0) return clicks

  // During track: align so accent falls at trackStart + beatOffsetSec (+ n bars)
  const firstAccent = trackStart + Math.max(0, beatOffsetSec)
  // Also schedule beats within the first bar before firstAccent if offset > 0
  // Walk beats from the grid that contains firstAccent
  const gridOrigin = firstAccent
  // Start a few beats before firstAccent if needed so early track has clicks
  let t = gridOrigin
  // Rewind to first click at/after trackStart
  while (t - interval >= trackStart - 1e-9) t -= interval
  // Find beat index relative to accent
  const end = trackStart + trackDurationSec + 0.05
  // Determine accent phase: accents at gridOrigin + n*barSec
  while (t < end) {
    if (t >= trackStart - 1e-9) {
      const dist = ((t - gridOrigin) / barSec) % 1
      const nearBar =
        Math.abs(dist) < 1e-4 || Math.abs(dist - 1) < 1e-4 || Math.abs(dist) < 0.001
      // accent if close to a bar boundary from gridOrigin
      const phase = ((t - gridOrigin) / interval) % ts.numerator
      const accent = Math.abs(phase) < 1e-3 || Math.abs(phase - ts.numerator) < 1e-3
      void nearBar
      clicks.push({ when: t, accent })
    }
    t += interval
  }

  return clicks
}

/** Create short click AudioBuffers (accent + normal). */
export function createClickBuffers(ctx: BaseAudioContext): {
  accent: AudioBuffer
  normal: AudioBuffer
} {
  const make = (freq: number, amp: number): AudioBuffer => {
    const sr = ctx.sampleRate
    const len = Math.floor(0.02 * sr)
    const buf = ctx.createBuffer(1, len, sr)
    const data = buf.getChannelData(0)
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (0.004 * sr))
      data[i] = amp * env * Math.sin((2 * Math.PI * freq * i) / sr)
    }
    return buf
  }
  return { accent: make(1800, 1), normal: make(1100, 0.65) }
}

/** Pure helper for tests: expected click times from t=0 with no track offset. */
export function expectedCountInTimes(
  bpm: number,
  bars: number,
  ts: TimeSignature,
): number[] {
  const interval = beatIntervalSec(bpm)
  const times: number[] = []
  const total = bars * ts.numerator
  for (let b = 0; b < total; b++) times.push(b * interval)
  return times
}
