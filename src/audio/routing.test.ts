// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { gainsForSwap, simulateStereoPeaks } from './routing'

describe('gainsForSwap', () => {
  it('identity keeps L→L and R→R with no crossfeed', () => {
    expect(gainsForSwap(false)).toEqual({
      lToL: 1,
      lToR: 0,
      rToL: 0,
      rToR: 1,
    })
  })

  it('swap crosses L↔R with no mono sum', () => {
    expect(gainsForSwap(true)).toEqual({
      lToL: 0,
      lToR: 1,
      rToL: 1,
      rToR: 0,
    })
  })
})

describe('stereo channel isolation (baked click L / track R)', () => {
  it('default: left energy stays left, right stays right', () => {
    const peaks = simulateStereoPeaks(false, 1, 0.5)
    expect(peaks.outL).toBe(1)
    expect(peaks.outR).toBe(0.5)
    expect(peaks.leftOnlyOnL).toBe(true)
  })

  it('swap: left file channel goes to right output', () => {
    const peaks = simulateStereoPeaks(true, 1, 0.5)
    expect(peaks.outL).toBe(0.5)
    expect(peaks.outR).toBe(1)
  })

  it('never averages channels into mono', () => {
    const g = gainsForSwap(false)
    // Each output comes from exactly one input
    expect(g.lToL + g.rToL).toBe(1)
    expect(g.lToR + g.rToR).toBe(1)
    expect(g.lToL + g.lToR).toBe(1)
    expect(g.rToL + g.rToR).toBe(1)
  })
})
