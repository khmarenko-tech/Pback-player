// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
export const MIN_PAD_COUNT = 1
export const MAX_PAD_COUNT = 24

export function clampPadCount(n: number): number {
  if (!Number.isFinite(n)) return 12
  return Math.max(MIN_PAD_COUNT, Math.min(MAX_PAD_COUNT, Math.round(n)))
}

export type GridLayout = {
  cols: number
  rows: number
  /** Limiting cell size in px (min of width/height of a cell) */
  cellSize: number
  cellWidth: number
  cellHeight: number
}

/**
 * Choose cols/rows for `count` pads to maximize button size inside
 * a W×H area (gap between cells). Prefers layouts that fit without scroll.
 */
export function bestPadGrid(
  count: number,
  width: number,
  height: number,
  gap = 10,
): GridLayout {
  const n = Math.max(1, Math.floor(count))
  if (width <= 0 || height <= 0) {
    const cols = Math.ceil(Math.sqrt(n))
    const rows = Math.ceil(n / cols)
    return { cols, rows, cellSize: 0, cellWidth: 0, cellHeight: 0 }
  }

  let best: GridLayout = {
    cols: 1,
    rows: n,
    cellSize: -1,
    cellWidth: 0,
    cellHeight: 0,
  }

  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const cellWidth = (width - gap * (cols - 1)) / cols
    const cellHeight = (height - gap * (rows - 1)) / rows
    if (cellWidth <= 0 || cellHeight <= 0) continue

    // Maximize the smaller side so buttons stay large and usable
    const cellSize = Math.min(cellWidth, cellHeight)
    // Tie-break: prefer more square cells, then fewer rows (less vertical waste)
    const better =
      cellSize > best.cellSize + 0.5 ||
      (Math.abs(cellSize - best.cellSize) <= 0.5 &&
        Math.abs(cellWidth - cellHeight) < Math.abs(best.cellWidth - best.cellHeight) - 0.5) ||
      (Math.abs(cellSize - best.cellSize) <= 0.5 &&
        Math.abs(cellWidth - cellHeight) <=
          Math.abs(best.cellWidth - best.cellHeight) + 0.5 &&
        rows < best.rows)

    if (better) {
      best = { cols, rows, cellSize, cellWidth, cellHeight }
    }
  }

  if (best.cellSize < 0) {
    const cols = Math.ceil(Math.sqrt(n))
    const rows = Math.ceil(n / cols)
    return { cols, rows, cellSize: 0, cellWidth: 0, cellHeight: 0 }
  }
  return best
}

/** Readable type scale from cell size (px). */
export function padTypeScale(cellSize: number): {
  fontPx: number
  indexPx: number
  namePx: number
  metaPx: number
  padPx: number
  radiusPx: number
} {
  const s = Math.max(48, cellSize)
  const fontPx = Math.max(11, Math.min(18, s * 0.09))
  return {
    fontPx,
    indexPx: Math.max(14, Math.min(36, s * 0.16)),
    namePx: Math.max(12, Math.min(28, s * 0.12)),
    metaPx: Math.max(10, Math.min(16, s * 0.08)),
    padPx: Math.max(8, Math.min(18, s * 0.08)),
    radiusPx: Math.max(10, Math.min(20, s * 0.08)),
  }
}
