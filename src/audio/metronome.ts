// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import type { TimeSignature } from './types'

export type MetronomeClick = {
  /** Absolute AudioContext time */
  when: number
  accent: boolean
}

/**
 * Beat interval in seconds for a given BPM.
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
 * Schedule so count-in ends exactly on the first musical beat (firstBeatSec into the file).
 * Audio may start before or during the count-in when leading silence is long.
 */
export type PlaybackSchedule = {
  /** When count-in metronome begins (AudioContext time). */
  countInStart: number
  /** Absolute time of the first musical downbeat (= end of count-in). */
  firstBeatAt: number
  /** When the audio buffer source starts. */
  audioWhen: number
  /** Offset into the audio buffer (seconds). */
  audioOffset: number
  /** Absolute end time of audio playback. */
  audioEndsAt: number
  countInSec: number
  firstBeatSec: number
}

export function planPlaybackSchedule(opts: {
  now: number
  /** Scheduling latency margin (default 30 ms). */
  latencySec?: number
  bpm: number
  timeSignature: TimeSignature
  countInBars: number
  /** Position of first downbeat in the audio file (seconds). */
  firstBeatSec: number
  bufferDurationSec: number
  /**
   * Seek into the file (skips count-in alignment of start; used for scrub).
   * When > 0, audio starts ASAP at this offset and metronome aligns to remaining grid.
   */
  seekOffsetSec?: number
}): PlaybackSchedule {
  const latency = opts.latencySec ?? 0.03
  const earliest = opts.now + latency
  const countInSec =
    opts.bpm > 0
      ? countInDurationSec(opts.bpm, Math.max(0, opts.countInBars), opts.timeSignature)
      : 0
  const firstBeatSec = Math.max(0, Math.min(opts.firstBeatSec, opts.bufferDurationSec))
  const seek = Math.max(0, opts.seekOffsetSec ?? 0)

  if (seek > 0) {
    // Scrub: no count-in; start ASAP at seek offset
    const audioWhen = earliest
    const audioOffset = Math.min(seek, Math.max(0, opts.bufferDurationSec - 0.01))
    const remaining = Math.max(0.01, opts.bufferDurationSec - audioOffset)
    // Virtual firstBeatAt for metronome grid relative to file
    const firstBeatAt = audioWhen + (firstBeatSec - audioOffset)
    return {
      countInStart: audioWhen,
      firstBeatAt,
      audioWhen,
      audioOffset,
      audioEndsAt: audioWhen + remaining,
      countInSec: 0,
      firstBeatSec,
    }
  }

  let countInStart: number
  let firstBeatAt: number
  let audioWhen: number

  if (countInSec >= firstBeatSec) {
    // Count-in longer than (or equal to) lead-in: start count-in ASAP;
    // audio begins during/at end of count-in so firstBeat lands on firstBeatAt.
    countInStart = earliest
    firstBeatAt = countInStart + countInSec
    audioWhen = firstBeatAt - firstBeatSec
  } else {
    // Lead-in longer than count-in: start audio ASAP so silence plays,
    // then count-in, then first beat.
    audioWhen = earliest
    firstBeatAt = audioWhen + firstBeatSec
    countInStart = firstBeatAt - countInSec
  }

  const audioOffset = 0
  const remaining = Math.max(0.01, opts.bufferDurationSec - audioOffset)
  return {
    countInStart,
    firstBeatAt,
    audioWhen,
    audioOffset,
    audioEndsAt: audioWhen + remaining,
    countInSec,
    firstBeatSec,
  }
}

/**
 * Schedule metronome clicks: count-in ending on firstBeatAt, then through the track
 * until audioEndsAt (sample-accurate, no setTimeout drift).
 */
export function planMetronomeClicks(opts: {
  /** When count-in begins (ignored if countInBars=0). */
  countInStart: number
  /** Absolute time of first musical downbeat (accent). */
  firstBeatAt: number
  bpm: number
  timeSignature: TimeSignature
  countInBars: number
  /** Absolute AudioContext time when audio playback ends. */
  audioEndsAt: number
  /** Continue clicks through the track after firstBeatAt. */
  throughTrack: boolean
}): MetronomeClick[] {
  const {
    countInStart,
    firstBeatAt,
    bpm,
    timeSignature: ts,
    countInBars,
    audioEndsAt,
    throughTrack,
  } = opts
  const interval = beatIntervalSec(bpm)
  const clicks: MetronomeClick[] = []

  if (countInBars > 0 && bpm > 0) {
    const totalBeats = countInBars * ts.numerator
    for (let b = 0; b < totalBeats; b++) {
      const when = countInStart + b * interval
      if (when >= firstBeatAt - 1e-6) break
      clicks.push({ when, accent: b % ts.numerator === 0 })
    }
  }

  if (!throughTrack || bpm <= 0) return clicks

  // Through track: grid origin at firstBeatAt (accent = beat 1)
  let t = firstBeatAt
  const end = audioEndsAt + 1e-4
  while (t < end) {
    const phase = ((t - firstBeatAt) / interval) % ts.numerator
    const accent =
      Math.abs(phase) < 1e-3 || Math.abs(phase - ts.numerator) < 1e-3
    clicks.push({ when: t, accent })
    t += interval
  }

  return clicks
}

/** @deprecated compatibility wrapper used by older tests — prefer planPlaybackSchedule. */
export function planMetronomeClicksLegacy(opts: {
  startAt: number
  bpm: number
  timeSignature: TimeSignature
  countInBars: number
  trackDurationSec: number
  beatOffsetSec: number
  throughTrack: boolean
}): MetronomeClick[] {
  const countInSec = countInDurationSec(opts.bpm, opts.countInBars, opts.timeSignature)
  const firstBeatAt = opts.startAt + countInSec + Math.max(0, opts.beatOffsetSec)
  const countInStart = firstBeatAt - countInSec
  const audioEndsAt = opts.startAt + countInSec + opts.trackDurationSec
  return planMetronomeClicks({
    countInStart,
    firstBeatAt,
    bpm: opts.bpm,
    timeSignature: opts.timeSignature,
    countInBars: opts.countInBars,
    audioEndsAt,
    throughTrack: opts.throughTrack,
  })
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
