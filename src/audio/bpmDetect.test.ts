// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { detectTempoFromAudioBuffer, synthesizeClickTrack } from './bpmDetect'

/** Minimal AudioBuffer-like object for Node/jsdom tests. */
class FakeAudioBuffer {
  readonly numberOfChannels: number
  readonly length: number
  readonly sampleRate: number
  readonly duration: number
  private channels: Float32Array[]

  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels
    this.length = length
    this.sampleRate = sampleRate
    this.duration = length / sampleRate
    this.channels = Array.from({ length: channels }, () => new Float32Array(length))
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!
  }
}

const fakeCtx = {
  sampleRate: 44100,
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new FakeAudioBuffer(channels, length, sampleRate) as unknown as AudioBuffer
  },
} as unknown as BaseAudioContext

describe('detectTempoFromAudioBuffer', () => {
  it.each([90, 120, 140])(
    'detects clean click track at %i BPM within ±1 (no half/double)',
    (bpm) => {
      const buf = synthesizeClickTrack(fakeCtx, bpm, 16, { beatsPerBar: 4 })
      const result = detectTempoFromAudioBuffer(buf)
      expect(result).not.toBeNull()
      expect(Math.abs(result!.bpm - bpm)).toBeLessThanOrEqual(1)
      expect(Math.abs(result!.bpm - bpm * 2)).toBeGreaterThan(5)
      expect(Math.abs(result!.bpm - bpm / 2)).toBeGreaterThan(5)
    },
  )

  it.each([
    { bpm: 90, silenceMs: 0 },
    { bpm: 90, silenceMs: 1300 },
    { bpm: 90, silenceMs: 4700 },
    { bpm: 120, silenceMs: 0 },
    { bpm: 120, silenceMs: 1300 },
    { bpm: 120, silenceMs: 4700 },
    { bpm: 140, silenceMs: 0 },
    { bpm: 140, silenceMs: 1300 },
    { bpm: 140, silenceMs: 4700 },
  ])(
    'detects first beat within ±15 ms at $bpm BPM with $silenceMs ms lead-in',
    ({ bpm, silenceMs }) => {
      const duration = Math.max(16, silenceMs / 1000 + 12)
      const buf = synthesizeClickTrack(fakeCtx, bpm, duration, {
        leadingSilenceMs: silenceMs,
        beatsPerBar: 4,
        leadingNoiseAmp: silenceMs > 0 ? 0.008 : 0,
      })
      const result = detectTempoFromAudioBuffer(buf, { beatsPerBar: 4 })
      expect(result).not.toBeNull()
      expect(Math.abs(result!.bpm - bpm)).toBeLessThanOrEqual(1)
      expect(Math.abs(result!.firstBeatMs - silenceMs)).toBeLessThanOrEqual(15)
    },
  )
})
