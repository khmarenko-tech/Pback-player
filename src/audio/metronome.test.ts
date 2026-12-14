// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import {
  barDurationSec,
  beatIntervalSec,
  countInDurationSec,
  expectedCountInTimes,
  planMetronomeClicks,
  planPlaybackSchedule,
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

describe('planPlaybackSchedule', () => {
  it('ends count-in exactly on first beat (count-in longer than lead-in)', () => {
    const s = planPlaybackSchedule({
      now: 10,
      latencySec: 0.03,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 1,
      firstBeatSec: 0.5,
      bufferDurationSec: 60,
    })
    expect(s.countInSec).toBeCloseTo(2, 6)
    expect(s.firstBeatAt - s.countInStart).toBeCloseTo(s.countInSec, 9)
    expect(s.audioWhen + s.firstBeatSec).toBeCloseTo(s.firstBeatAt, 9)
    expect(s.countInStart).toBeCloseTo(10.03, 6)
    expect(s.audioWhen).toBeGreaterThan(s.countInStart)
  })

  it('starts audio before count-in when lead-in is longer', () => {
    const s = planPlaybackSchedule({
      now: 0,
      latencySec: 0.03,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 1,
      firstBeatSec: 4.7,
      bufferDurationSec: 60,
    })
    expect(s.audioWhen).toBeCloseTo(0.03, 6)
    expect(s.firstBeatAt).toBeCloseTo(0.03 + 4.7, 6)
    expect(s.countInStart).toBeCloseTo(s.firstBeatAt - 2, 6)
    expect(s.audioWhen).toBeLessThan(s.countInStart)
    expect(s.firstBeatAt - s.countInStart).toBeCloseTo(s.countInSec, 9)
  })

  it('with count-in 0 still aligns firstBeatAt to file position', () => {
    const s = planPlaybackSchedule({
      now: 5,
      latencySec: 0.03,
      bpm: 90,
      timeSignature: TS44,
      countInBars: 0,
      firstBeatSec: 1.3,
      bufferDurationSec: 30,
    })
    expect(s.countInSec).toBe(0)
    expect(s.audioWhen).toBeCloseTo(5.03, 6)
    expect(s.firstBeatAt).toBeCloseTo(5.03 + 1.3, 6)
  })
})

describe('planMetronomeClicks', () => {
  it('schedules count-in accents ending before firstBeatAt', () => {
    const clicks = planMetronomeClicks({
      countInStart: 10,
      firstBeatAt: 12,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 1,
      audioEndsAt: 12,
      throughTrack: false,
    })
    expect(clicks).toHaveLength(4)
    expect(clicks.map((c) => c.when)).toEqual([10, 10.5, 11, 11.5])
    expect(clicks.map((c) => c.accent)).toEqual([true, false, false, false])
    expect(expectedCountInTimes(120, 1, TS44)).toEqual([0, 0.5, 1, 1.5])
  })

  it('scheduling: count-in end == first beat time', () => {
    const schedule = planPlaybackSchedule({
      now: 0,
      latencySec: 0,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 2,
      firstBeatSec: 1.3,
      bufferDurationSec: 20,
    })
    expect(schedule.firstBeatAt).toBeCloseTo(
      schedule.countInStart + schedule.countInSec,
      9,
    )
    const clicks = planMetronomeClicks({
      countInStart: schedule.countInStart,
      firstBeatAt: schedule.firstBeatAt,
      bpm: 120,
      timeSignature: TS44,
      countInBars: 2,
      audioEndsAt: schedule.audioEndsAt,
      throughTrack: true,
    })
    const through = clicks.filter((c) => c.when >= schedule.firstBeatAt - 1e-9)
    expect(through[0]!.when).toBeCloseTo(schedule.firstBeatAt, 9)
    expect(through[0]!.accent).toBe(true)
    // Audio position at firstBeatAt equals firstBeatSec
    expect(schedule.audioWhen + schedule.firstBeatSec).toBeCloseTo(
      schedule.firstBeatAt,
      9,
    )
  })

  it('schedules two bars of 3/4 count-in', () => {
    const clicks = planMetronomeClicks({
      countInStart: 0,
      firstBeatAt: countInDurationSec(90, 2, TS34),
      bpm: 90,
      timeSignature: TS34,
      countInBars: 2,
      audioEndsAt: 10,
      throughTrack: false,
    })
    expect(clicks).toHaveLength(6)
    expect(clicks.filter((c) => c.accent)).toHaveLength(2)
  })

  it('keeps sample-accurate spacing through a long track (no drift)', () => {
    const bpm = 120
    const interval = beatIntervalSec(bpm)
    const firstBeatAt = 1
    const audioEndsAt = 361
    const clicks = planMetronomeClicks({
      countInStart: 1,
      firstBeatAt,
      bpm,
      timeSignature: TS44,
      countInBars: 0,
      audioEndsAt,
      throughTrack: true,
    })
    expect(clicks.length).toBeGreaterThan(700)
    expect(clicks[0]!.when).toBeCloseTo(firstBeatAt, 9)
    expect(clicks[0]!.accent).toBe(true)
    for (let i = 1; i < clicks.length; i++) {
      expect(clicks[i]!.when - clicks[i - 1]!.when).toBeCloseTo(interval, 9)
    }
  })
})
