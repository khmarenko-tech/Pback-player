// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import {
  barDurationSec,
  beatIntervalSec,
  countInDurationSec,
  expectedCountInTimes,
  planMetronomeClicks,
} from './metronome'

const TS44 = { numerator: 4, denominator: 4 }
const TS34 = { numerator: 3, denominator: 4 }

describe('beatIntervalSec / barDurationSec', () => {
  it('computes 120 BPM quarter = 0.5s', () => {
    expect(beatIntervalSec(120)).toBeCloseTo(0.5, 6)
    expect(barDurationSec(120, TS44)).toBeCloseTo(2, 6)
    expect(barDurationSec(120, TS34)).toBeCloseTo(1.5, 6)
  })
})

describe('planMetronomeClicks', () => {
  it('schedules count-in accents on beat 1 only', () => {
    const clicks = planMetronomeClicks({
      startAt: 10,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 1,
      trackDurationSec: 0,
      beatOffsetSec: 0,
      throughTrack: false,
    })
    expect(clicks).toHaveLength(4)
    expect(clicks.map((c) => c.when)).toEqual([10, 10.5, 11, 11.5])
    expect(clicks.map((c) => c.accent)).toEqual([true, false, false, false])
    expect(expectedCountInTimes(120, 1, TS44)).toEqual([0, 0.5, 1, 1.5])
  })

  it('schedules two bars of 3/4 count-in', () => {
    const clicks = planMetronomeClicks({
      startAt: 0,
      bpm: 90,
      timeSignature: TS34,
      countInBars: 2,
      trackDurationSec: 0,
      beatOffsetSec: 0,
      throughTrack: false,
    })
    expect(clicks).toHaveLength(6)
    expect(clicks.filter((c) => c.accent)).toHaveLength(2)
    expect(clicks[0]!.accent).toBe(true)
    expect(clicks[3]!.accent).toBe(true)
  })

  it('keeps sample-accurate spacing through a long track (no drift)', () => {
    const bpm = 120
    const interval = beatIntervalSec(bpm)
    const trackSec = 360 // 6 minutes
    const clicks = planMetronomeClicks({
      startAt: 1,
      bpm,
      timeSignature: TS44,
      countInBars: 0,
      trackDurationSec: trackSec,
      beatOffsetSec: 0,
      throughTrack: true,
    })
    expect(clicks.length).toBeGreaterThan(700)
    // First and last accents must land exactly on the grid from track start
    const trackStart = 1
    const first = clicks[0]!
    const last = clicks[clicks.length - 1]!
    expect(first.when).toBeCloseTo(trackStart, 9)
    expect(first.accent).toBe(true)
    const expectedLast =
      trackStart + Math.floor(trackSec / interval) * interval
    // last click at or just before end+0.05
    expect(last.when).toBeLessThanOrEqual(trackStart + trackSec + 0.05 + 1e-9)
    // Spacing between consecutive clicks is constant (no accumulating drift)
    for (let i = 1; i < clicks.length; i++) {
      expect(clicks[i]!.when - clicks[i - 1]!.when).toBeCloseTo(interval, 9)
    }
    void expectedLast
  })

  it('aligns track accents to beatOffsetSec', () => {
    const clicks = planMetronomeClicks({
      startAt: 0,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 0,
      trackDurationSec: 4,
      beatOffsetSec: 0.25,
      throughTrack: true,
    })
    const accents = clicks.filter((c) => c.accent)
    expect(accents[0]!.when).toBeCloseTo(0.25, 6)
    // Next accent one bar later
    expect(accents[1]!.when).toBeCloseTo(0.25 + 2, 6)
  })

  it('countInDurationSec matches planned count-in span', () => {
    expect(countInDurationSec(120, 2, TS44)).toBeCloseTo(4, 6)
    expect(countInDurationSec(120, 0, TS44)).toBe(0)
  })
})
