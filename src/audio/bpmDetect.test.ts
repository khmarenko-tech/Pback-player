// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import {
  detectTempoFromAudioBuffer,
  detectTempoFromAudioBufferAsync,
  synthesizeAcousticPlucks,
  synthesizeClickTrack,
  synthesizeRockMix,
} from './bpmDetect'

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
  it.each([90, 120, 140, 162, 174])(
    'detects clean click track at %i BPM within ±2 (no half/double)',
    (bpm) => {
      const buf = synthesizeClickTrack(fakeCtx, bpm, 24, { beatsPerBar: 4 })
      const result = detectTempoFromAudioBuffer(buf)
      expect(result).not.toBeNull()
      expect(Math.abs(result!.bpm - bpm)).toBeLessThanOrEqual(2)
      expect(Math.abs(result!.bpm - bpm * 2)).toBeGreaterThan(5)
      expect(Math.abs(result!.bpm - bpm / 2)).toBeGreaterThan(5)
      // Must not stick on the historic 197 false peak
      expect(Math.abs(result!.bpm - 197)).toBeGreaterThan(5)
    },
  )

  it.each([
    { bpm: 90, silenceMs: 0 },
    { bpm: 120, silenceMs: 1300 },
    { bpm: 140, silenceMs: 4700 },
    { bpm: 162, silenceMs: 2000 },
    { bpm: 174, silenceMs: 800 },
  ])(
    'first beat = sound start ±10 ms at $bpm BPM with $silenceMs ms lead-in',
    ({ bpm, silenceMs }) => {
      const duration = Math.max(24, silenceMs / 1000 + 16)
      const buf = synthesizeClickTrack(fakeCtx, bpm, duration, {
        leadingSilenceMs: silenceMs,
        beatsPerBar: 4,
      })
      const result = detectTempoFromAudioBuffer(buf, { beatsPerBar: 4 })
      expect(result).not.toBeNull()
      expect(Math.abs(result!.bpm - bpm)).toBeLessThanOrEqual(2)
      expect(Math.abs(result!.firstBeatMs - silenceMs)).toBeLessThanOrEqual(10)
    },
  )

  it('detects rock-like mix at 162 BPM with 2 s quiet intro (kick path)', () => {
    const silenceMs = 2000
    const buf = synthesizeRockMix(fakeCtx, 162, 40, { leadingSilenceMs: silenceMs })
    const result = detectTempoFromAudioBuffer(buf)
    expect(result).not.toBeNull()
    expect(Math.abs(result!.bpm - 162)).toBeLessThanOrEqual(3)
    expect(Math.abs(result!.firstBeatMs - silenceMs)).toBeLessThanOrEqual(10)
    expect(Math.abs(result!.bpm - 197)).toBeGreaterThan(5)
    // Prefer kick path when kick energy is present
    expect(result!.path).toBe('kick')
  })

  it('falls back to full signal for acoustic (no kick) and finds tempo', () => {
    const silenceMs = 500
    const buf = synthesizeAcousticPlucks(fakeCtx, 120, 30, {
      leadingSilenceMs: silenceMs,
    })
    const result = detectTempoFromAudioBuffer(buf)
    expect(result).not.toBeNull()
    expect(Math.abs(result!.bpm - 120)).toBeLessThanOrEqual(3)
    expect(Math.abs(result!.firstBeatMs - silenceMs)).toBeLessThanOrEqual(10)
    expect(result!.path).toBe('full')
  })

  it('rock mix at 164 BPM is detected within ±0.5 (kick path)', () => {
    const buf = synthesizeRockMix(fakeCtx, 164, 120, { leadingSilenceMs: 130 })
    const result = detectTempoFromAudioBuffer(buf)
    expect(result).not.toBeNull()
    expect(Math.abs(result!.bpm - 164)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(result!.firstBeatMs - 130)).toBeLessThanOrEqual(10)
    expect(result!.path).toBe('kick')
  })

  it('click track at 163.3 BPM is detected within ±0.5 (no integer-lag quantisation)', () => {
    const buf = synthesizeClickTrack(fakeCtx, 163.3, 120, { leadingSilenceMs: 130 })
    const result = detectTempoFromAudioBuffer(buf)
    expect(result).not.toBeNull()
    expect(Math.abs(result!.bpm - 163.3)).toBeLessThanOrEqual(0.5)
  })

  it.each([128, 97])('rock mix at %i BPM is detected within ±0.5', (bpm) => {
    const buf = synthesizeRockMix(fakeCtx, bpm, 120, { leadingSilenceMs: 300 })
    const result = detectTempoFromAudioBuffer(buf)
    expect(result).not.toBeNull()
    expect(Math.abs(result!.bpm - bpm)).toBeLessThanOrEqual(0.5)
  })

  it('async detector agrees with the sync one and reports progress', async () => {
    const buf = synthesizeRockMix(fakeCtx, 164, 60, { leadingSilenceMs: 130 })
    const phases: string[] = []
    const a = await detectTempoFromAudioBufferAsync(buf, {
      onProgress: (p) => phases.push(p.phase),
    })
    const s = detectTempoFromAudioBuffer(buf)
    expect(a).not.toBeNull()
    expect(a!.bpm).toBe(s!.bpm)
    expect(a!.firstBeatMs).toBe(s!.firstBeatMs)
    expect(phases.at(-1)).toBe('Готово')
  })

  describe('sample-rate independence (Android decodes at 48000, desktop at 44100)', () => {
    const ctxAt = (sampleRate: number) =>
      ({
        sampleRate,
        createBuffer(channels: number, length: number, sr: number) {
          return new FakeAudioBuffer(channels, length, sr) as unknown as AudioBuffer
        },
      }) as unknown as BaseAudioContext
    const rates = [22050, 32000, 44100, 48000]

    // 150 and 160 are exact integer periods at a 400 Hz envelope (150 / 160 samples
    // hop-aligned) — the case that used to turn 150 into 160 at 48000 Hz.
    it.each([150, 160, 164, 128])('rock mix at %i BPM: same, correct result at every rate', (bpm) => {
      const results = rates.map((sr) => {
        const buf = synthesizeRockMix(ctxAt(sr), bpm, 60, { leadingSilenceMs: 3170 })
        const r = detectTempoFromAudioBuffer(buf)
        expect(r).not.toBeNull()
        expect(Math.abs(r!.firstBeatMs - 3170)).toBeLessThanOrEqual(10)
        return r!.bpm
      })
      for (const b of results) expect(Math.abs(b - bpm)).toBeLessThanOrEqual(0.5)
      expect(Math.max(...results) - Math.min(...results)).toBeLessThanOrEqual(0.3)
    })

    it.each([85, 150.7, 163.3])('click track at %f BPM is rate independent', (bpm) => {
      const results = rates.map((sr) => {
        const r = detectTempoFromAudioBuffer(
          synthesizeClickTrack(ctxAt(sr), bpm, 60, { leadingSilenceMs: 300 }),
        )
        expect(r).not.toBeNull()
        return r!.bpm
      })
      for (const b of results) expect(Math.abs(b - bpm)).toBeLessThanOrEqual(0.5)
    })

    it('the async detector gives the same BPM at 44100 and 48000', async () => {
      const a = await detectTempoFromAudioBufferAsync(
        synthesizeRockMix(ctxAt(44100), 150, 60, { leadingSilenceMs: 500 }),
      )
      const b = await detectTempoFromAudioBufferAsync(
        synthesizeRockMix(ctxAt(48000), 150, 60, { leadingSilenceMs: 500 }),
      )
      expect(a!.bpm).toBe(b!.bpm)
      expect(Math.abs(a!.bpm - 150)).toBeLessThanOrEqual(0.5)
    })
  })
})
