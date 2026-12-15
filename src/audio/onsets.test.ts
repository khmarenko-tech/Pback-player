// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { synthesizeClickTrack } from './bpmDetect'
import { detectOnsetMs, snapToNearestOnset } from './onsets'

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

describe('detectOnsetMs', () => {
  it('finds onsets near click times for a 120 BPM track with lead-in', () => {
    const silenceMs = 1300
    const buf = synthesizeClickTrack(fakeCtx, 120, 8, {
      leadingSilenceMs: silenceMs,
      beatsPerBar: 4,
    })
    const onsets = detectOnsetMs(buf)
    expect(onsets.length).toBeGreaterThan(4)
    // First onset near the first click
    expect(Math.abs(onsets[0]! - silenceMs)).toBeLessThanOrEqual(25)
  })
})

describe('snapToNearestOnset', () => {
  it('snaps within threshold and leaves alone outside', () => {
    const onsets = [1000, 1500, 2000]
    expect(snapToNearestOnset(1015, onsets, 40)).toBe(1000)
    expect(snapToNearestOnset(1480, onsets, 40)).toBe(1500)
    expect(snapToNearestOnset(1300, onsets, 40)).toBe(1300)
  })
})
