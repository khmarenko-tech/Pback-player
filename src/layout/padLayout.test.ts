// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { bestPadGrid, clampPadCount, padTypeScale } from './padLayout'

describe('clampPadCount', () => {
  it('clamps to 1..24', () => {
    expect(clampPadCount(0)).toBe(1)
    expect(clampPadCount(1)).toBe(1)
    expect(clampPadCount(12)).toBe(12)
    expect(clampPadCount(24)).toBe(24)
    expect(clampPadCount(99)).toBe(24)
  })
})

describe('bestPadGrid', () => {
  it('uses 1 column for a single pad', () => {
    const g = bestPadGrid(1, 400, 600, 10)
    expect(g.cols).toBe(1)
    expect(g.rows).toBe(1)
    expect(g.cellSize).toBeGreaterThan(100)
  })

  it('picks a compact grid that maximizes cell size for 4 pads', () => {
    const square = bestPadGrid(4, 400, 400, 10)
    expect(square.cols).toBe(2)
    expect(square.rows).toBe(2)
  })

  it('uses more columns in landscape for many pads', () => {
    const land = bestPadGrid(12, 800, 300, 10)
    const port = bestPadGrid(12, 360, 700, 10)
    expect(land.cols).toBeGreaterThanOrEqual(port.cols)
    expect(land.cellSize).toBeGreaterThan(0)
    expect(port.cellSize).toBeGreaterThan(0)
  })

  it('fewer pads yields larger cells in the same area', () => {
    const few = bestPadGrid(4, 360, 640, 10)
    const many = bestPadGrid(16, 360, 640, 10)
    expect(few.cellSize).toBeGreaterThan(many.cellSize)
  })
})

describe('padTypeScale', () => {
  it('grows type with cell size', () => {
    const small = padTypeScale(80)
    const large = padTypeScale(220)
    expect(large.namePx).toBeGreaterThan(small.namePx)
    expect(large.indexPx).toBeGreaterThan(small.indexPx)
  })
})
