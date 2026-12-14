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

  copyToChannel(source: Float32Array, channel: number, startInChannel = 0): void {
    this.channels[channel]!.set(source, startInChannel)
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
      expect(result!.bpm).toBeGreaterThanOrEqual(bpm - 1)
      expect(result!.bpm).toBeLessThanOrEqual(bpm + 1)
      // Reject half/double as "correct" when exact is available
      expect(Math.abs(result!.bpm - bpm)).toBeLessThanOrEqual(1)
      expect(Math.abs(result!.bpm - bpm * 2)).toBeGreaterThan(5)
      expect(Math.abs(result!.bpm - bpm / 2)).toBeGreaterThan(5)
    },
  )

  it('returns offset near first click when offsetMs is set', () => {
    const buf = synthesizeClickTrack(fakeCtx, 120, 12, { offsetMs: 250, beatsPerBar: 4 })
    const result = detectTempoFromAudioBuffer(buf)
    expect(result).not.toBeNull()
    expect(result!.bpm).toBeGreaterThanOrEqual(119)
    expect(result!.bpm).toBeLessThanOrEqual(121)
    // Allow generous tolerance on phase estimate
    expect(result!.beatOffsetMs).toBeGreaterThanOrEqual(150)
    expect(result!.beatOffsetMs).toBeLessThanOrEqual(400)
  })
})
