// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef, useState } from 'react'
import {
  SNAP_THRESHOLD_MS,
  detectOnsetMs,
  snapToNearestOnset,
} from '../audio/onsets'

const MIN_WINDOW_SEC = 0.25
const MAX_WINDOW_SEC = 15
const DEFAULT_WINDOW_SEC = 1.2
const WAVE_H = 88
const MAG_H = 72
const MAG_W = 140
const MAG_ZOOM = 5

type Props = {
  buffer: AudioBuffer | null
  firstBeatMs: number
  onChange: (ms: number) => void
  disabled?: boolean
  /** BPM for beat-grid overlay (optional). */
  bpm?: number
  beatsPerBar?: number
  snapEnabled: boolean
}

type PointerMode = 'none' | 'drag-marker' | 'pan' | 'pinch'

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

function mixMonoPeak(
  buffer: AudioBuffer,
  startSample: number,
  endSample: number,
): number {
  const nCh = buffer.numberOfChannels
  let max = 0
  for (let c = 0; c < nCh; c++) {
    const ch = buffer.getChannelData(c)
    for (let i = startSample; i < endSample; i++) {
      const a = Math.abs(ch[i]!)
      if (a > max) max = a
    }
  }
  return max
}

/** Zoomable / pannable first-beat waveform with snap, grid, and finger magnifier. */
export function FirstBeatWaveform({
  buffer,
  firstBeatMs,
  onChange,
  disabled,
  bpm,
  beatsPerBar = 4,
  snapEnabled,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [windowSec, setWindowSec] = useState(DEFAULT_WINDOW_SEC)
  const [viewStartSec, setViewStartSec] = useState(() =>
    Math.max(0, firstBeatMs / 1000 - DEFAULT_WINDOW_SEC / 2),
  )
  const [onsets, setOnsets] = useState<number[]>([])
  const [dragging, setDragging] = useState(false)
  const [mag, setMag] = useState<{
    x: number
    y: number
    markerMs: number
  } | null>(null)

  const modeRef = useRef<PointerMode>('none')
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{ dist: number; windowSec: number; centerSec: number } | null>(
    null,
  )
  const panRef = useRef<{ x: number; y: number; startSec: number; moved: boolean } | null>(
    null,
  )
  const dragRef = useRef<{
    originX: number
    originY: number
    originMs: number
    waveTop: number
  } | null>(null)
  const viewRef = useRef({ windowSec, viewStartSec, firstBeatMs })
  viewRef.current = { windowSec, viewStartSec, firstBeatMs }

  // Detect onsets when buffer changes
  useEffect(() => {
    if (!buffer) {
      setOnsets([])
      return
    }
    setOnsets(detectOnsetMs(buffer))
  }, [buffer])

  // Center view on first beat when buffer / marker jumps in from outside
  useEffect(() => {
    if (!buffer) return
    const half = windowSec / 2
    const center = firstBeatMs / 1000
    const maxStart = Math.max(0, buffer.duration - windowSec)
    setViewStartSec(clamp(center - half, 0, maxStart))
    // Only when window is still default-ish or marker left the view
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional recenter on buffer load
  }, [buffer])

  // Keep marker in view when it moves via nudge buttons
  useEffect(() => {
    if (!buffer || dragging) return
    const t = firstBeatMs / 1000
    const margin = windowSec * 0.15
    if (t < viewStartSec + margin) {
      setViewStartSec(Math.max(0, t - windowSec * 0.35))
    } else if (t > viewStartSec + windowSec - margin) {
      const maxStart = Math.max(0, buffer.duration - windowSec)
      setViewStartSec(clamp(t - windowSec * 0.65, 0, maxStart))
    }
  }, [firstBeatMs, windowSec, viewStartSec, buffer, dragging])

  const draw = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const cssW = canvas.clientWidth || 320
    const cssH = WAVE_H
    canvas.width = Math.floor(cssW * dpr)
    canvas.height = Math.floor(cssH * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = '#0B1220'
    ctx.fillRect(0, 0, cssW, cssH)

    const { windowSec: win, viewStartSec: start } = viewRef.current
    const markerMs = viewRef.current.firstBeatMs

    if (!buffer) {
      ctx.fillStyle = '#8b9bb4'
      ctx.font = '12px sans-serif'
      ctx.fillText('Нет волны', 8, cssH / 2 + 4)
      return
    }

    const sr = buffer.sampleRate
    const buckets = Math.min(480, Math.max(120, Math.floor(cssW)))
    const mid = cssH / 2
    const endSec = start + win
    const startSample = Math.floor(start * sr)
    const endSample = Math.min(buffer.length, Math.floor(endSec * sr))
    const span = Math.max(1, endSample - startSample)

    // Waveform
    ctx.fillStyle = '#3d8bfd'
    for (let b = 0; b < buckets; b++) {
      const s0 = startSample + Math.floor((b / buckets) * span)
      const s1 = startSample + Math.floor(((b + 1) / buckets) * span)
      const peak = mixMonoPeak(buffer, s0, Math.max(s0 + 1, s1))
      const h = Math.max(1, peak * (cssH * 0.42))
      const x = (b / buckets) * cssW
      const barW = Math.max(1, cssW / buckets)
      ctx.fillRect(x, mid - h, barW * 0.9, h * 2)
    }

    // Beat grid (bonus) — aligned to firstBeatMs / BPM
    if (bpm && bpm > 0) {
      const interval = 60 / bpm
      const barBeats = Math.max(1, beatsPerBar)
      const firstBeatSec = markerMs / 1000
      let i = Math.floor((start - firstBeatSec) / interval) - 1
      for (let k = 0; k < 256; k++, i++) {
        const t = firstBeatSec + i * interval
        if (t < start - 0.001) continue
        if (t > endSec + 0.001) break
        const x = ((t - start) / win) * cssW
        const down = ((i % barBeats) + barBeats) % barBeats === 0
        ctx.strokeStyle = down ? 'rgba(240,193,74,0.45)' : 'rgba(139,155,180,0.22)'
        ctx.lineWidth = down ? 1.5 : 1
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, cssH)
        ctx.stroke()
      }
    }

    // Onset ticks
    ctx.strokeStyle = 'rgba(120, 220, 180, 0.85)'
    ctx.lineWidth = 1
    for (const o of onsets) {
      const t = o / 1000
      if (t < start || t > endSec) continue
      const x = ((t - start) / win) * cssW
      ctx.beginPath()
      ctx.moveTo(x, cssH - 14)
      ctx.lineTo(x, cssH)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, 10)
      ctx.stroke()
    }

    // Marker
    const mx = ((markerMs / 1000 - start) / win) * cssW
    if (mx >= -2 && mx <= cssW + 2) {
      ctx.strokeStyle = '#f0c14a'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(mx, 0)
      ctx.lineTo(mx, cssH)
      ctx.stroke()
      ctx.fillStyle = '#f0c14a'
      ctx.beginPath()
      ctx.moveTo(mx, 0)
      ctx.lineTo(mx - 6, 11)
      ctx.lineTo(mx + 6, 11)
      ctx.closePath()
      ctx.fill()
    }

    // Scale label
    ctx.fillStyle = 'rgba(139,155,180,0.9)'
    ctx.font = '11px sans-serif'
    ctx.fillText(`${win.toFixed(win < 1 ? 2 : 1)} с`, 6, 14)
  }

  useEffect(() => {
    draw()
  }, [buffer, firstBeatMs, windowSec, viewStartSec, onsets, bpm, beatsPerBar, mag])

  const secFromClientX = (clientX: number): number => {
    const canvas = canvasRef.current
    if (!canvas) return firstBeatMs / 1000
    const rect = canvas.getBoundingClientRect()
    const x = clamp(clientX - rect.left, 0, rect.width)
    return viewStartSec + (x / rect.width) * windowSec
  }

  const applyWindow = (nextWin: number, centerSec: number) => {
    if (!buffer) return
    const win = clamp(nextWin, MIN_WINDOW_SEC, MAX_WINDOW_SEC)
    const maxStart = Math.max(0, buffer.duration - win)
    setWindowSec(win)
    setViewStartSec(clamp(centerSec - win / 2, 0, maxStart))
  }

  const finishDrag = (ms: number) => {
    const snapped = snapEnabled ? snapToNearestOnset(ms, onsets, SNAP_THRESHOLD_MS) : ms
    onChange(Math.max(0, Math.round(snapped)))
    setMag(null)
    setDragging(false)
    modeRef.current = 'none'
    dragRef.current = null
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled || !buffer) return
    const canvas = canvasRef.current
    if (!canvas) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture(e.pointerId)

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()]
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y)
      const centerSec =
        (secFromClientX(pts[0]!.x) + secFromClientX(pts[1]!.x)) / 2
      pinchRef.current = { dist, windowSec, centerSec }
      modeRef.current = 'pinch'
      panRef.current = null
      dragRef.current = null
      setMag(null)
      setDragging(false)
      return
    }

    const rect = canvas.getBoundingClientRect()
    const markerX =
      ((firstBeatMs / 1000 - viewStartSec) / windowSec) * rect.width
    const localX = e.clientX - rect.left
    const nearMarker = Math.abs(localX - markerX) < 28

    if (nearMarker) {
      modeRef.current = 'drag-marker'
      setDragging(true)
      dragRef.current = {
        originX: e.clientX,
        originY: e.clientY,
        originMs: firstBeatMs,
        waveTop: rect.top,
      }
      setMag({
        x: clamp(localX, MAG_W / 2, rect.width - MAG_W / 2),
        y: -MAG_H - 8,
        markerMs: firstBeatMs,
      })
    } else {
      modeRef.current = 'pan'
      panRef.current = {
        x: e.clientX,
        y: e.clientY,
        startSec: viewStartSec,
        moved: false,
      }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (disabled || !buffer) return
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }

    if (modeRef.current === 'pinch' && pointersRef.current.size >= 2 && pinchRef.current) {
      const pts = [...pointersRef.current.values()]
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y)
      const scale = pinchRef.current.dist > 0 ? pinchRef.current.dist / dist : 1
      applyWindow(pinchRef.current.windowSec * scale, pinchRef.current.centerSec)
      return
    }

    if (modeRef.current === 'pan' && panRef.current) {
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const dx = e.clientX - panRef.current.x
      const dy = e.clientY - panRef.current.y
      if (Math.hypot(dx, dy) > 6) panRef.current.moved = true
      const dSec = -(dx / rect.width) * windowSec
      const maxStart = Math.max(0, buffer.duration - windowSec)
      setViewStartSec(clamp(panRef.current.startSec + dSec, 0, maxStart))
      return
    }

    if (modeRef.current === 'drag-marker' && dragRef.current) {
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      // Fine-drag: further vertically from wave → slower horizontal movement
      const dy = Math.abs(e.clientY - dragRef.current.waveTop - WAVE_H / 2)
      const fine = clamp(1 - dy / 180, 0.12, 1)
      const dx = e.clientX - dragRef.current.originX
      const dMs = (dx / rect.width) * windowSec * 1000 * fine
      const ms = Math.max(0, Math.round(dragRef.current.originMs + dMs))
      onChange(ms)
      const localX = clamp(e.clientX - rect.left, 0, rect.width)
      setMag({
        x: clamp(localX, MAG_W / 2, rect.width - MAG_W / 2),
        y: -MAG_H - 8,
        markerMs: ms,
      })
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId)
    if (modeRef.current === 'pinch') {
      if (pointersRef.current.size < 2) {
        pinchRef.current = null
        modeRef.current = 'none'
      }
      return
    }
    if (modeRef.current === 'pan') {
      // Short tap (no pan) places the marker
      if (panRef.current && !panRef.current.moved) {
        const ms = Math.round(secFromClientX(e.clientX) * 1000)
        finishDrag(ms)
        return
      }
      panRef.current = null
      modeRef.current = 'none'
      return
    }
    if (modeRef.current === 'drag-marker') {
      finishDrag(viewRef.current.firstBeatMs)
    }
  }

  // Magnifier canvas
  const magCanvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!mag || !buffer || !magCanvasRef.current) return
    const canvas = magCanvasRef.current
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.floor(MAG_W * dpr)
    canvas.height = Math.floor(MAG_H * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#071018'
    ctx.fillRect(0, 0, MAG_W, MAG_H)

    const magWin = windowSec / MAG_ZOOM
    const center = mag.markerMs / 1000
    const start = Math.max(0, center - magWin / 2)
    const sr = buffer.sampleRate
    const startSample = Math.floor(start * sr)
    const endSample = Math.min(buffer.length, Math.floor((start + magWin) * sr))
    const span = Math.max(1, endSample - startSample)
    const buckets = 100
    const mid = MAG_H / 2
    ctx.fillStyle = '#5aa2ff'
    for (let b = 0; b < buckets; b++) {
      const s0 = startSample + Math.floor((b / buckets) * span)
      const s1 = startSample + Math.floor(((b + 1) / buckets) * span)
      const peak = mixMonoPeak(buffer, s0, Math.max(s0 + 1, s1))
      const h = Math.max(1, peak * (MAG_H * 0.4))
      ctx.fillRect((b / buckets) * MAG_W, mid - h, Math.max(1, MAG_W / buckets), h * 2)
    }
    // Onsets in mag
    ctx.strokeStyle = 'rgba(120, 220, 180, 0.9)'
    for (const o of onsets) {
      const t = o / 1000
      if (t < start || t > start + magWin) continue
      const x = ((t - start) / magWin) * MAG_W
      ctx.beginPath()
      ctx.moveTo(x, MAG_H - 10)
      ctx.lineTo(x, MAG_H)
      ctx.stroke()
    }
    const mx = ((mag.markerMs / 1000 - start) / magWin) * MAG_W
    ctx.strokeStyle = '#f0c14a'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(mx, 0)
    ctx.lineTo(mx, MAG_H)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(240,193,74,0.5)'
    ctx.strokeRect(0.5, 0.5, MAG_W - 1, MAG_H - 1)
  }, [mag, buffer, windowSec, onsets])

  return (
    <div className="first-beat-editor" ref={wrapRef}>
      <div className="first-beat-wave-wrap">
        {mag && (
          <div
            className="first-beat-mag"
            style={{
              left: mag.x - MAG_W / 2,
              top: mag.y,
              width: MAG_W,
              height: MAG_H,
            }}
          >
            <canvas ref={magCanvasRef} width={MAG_W} height={MAG_H} />
          </div>
        )}
        <canvas
          ref={canvasRef}
          className="first-beat-wave"
          height={WAVE_H}
          aria-label="Первая доля на волне"
          style={{
            width: '100%',
            height: WAVE_H,
            touchAction: 'none',
            cursor: disabled ? 'default' : 'ew-resize',
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
      </div>
      <p className="hint first-beat-wave-hint">
        Щипок — масштаб ({MIN_WINDOW_SEC}–{MAX_WINDOW_SEC} с), свайп — прокрутка.
        Тяните маркер; выше волны — точнее. Засечки — атаки.
      </p>
    </div>
  )
}

export const FIRST_BEAT_WAVE_WINDOW_SEC = MAX_WINDOW_SEC
