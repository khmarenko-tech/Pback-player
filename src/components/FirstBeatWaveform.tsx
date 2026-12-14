// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef } from 'react'

const WINDOW_SEC = 15

type Props = {
  /** Peak amplitudes 0..1 for drawing (optional — computed from buffer if omitted). */
  peaks?: Float32Array | null
  buffer: AudioBuffer | null
  /** Marker position in ms. */
  firstBeatMs: number
  onChange: (ms: number) => void
  disabled?: boolean
}

function buildPeaks(buffer: AudioBuffer, buckets: number): Float32Array {
  const sr = buffer.sampleRate
  const len = Math.min(buffer.length, Math.floor(WINDOW_SEC * sr))
  const peaks = new Float32Array(buckets)
  const ch0 = buffer.getChannelData(0)
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null
  const hop = Math.max(1, Math.floor(len / buckets))
  for (let b = 0; b < buckets; b++) {
    let max = 0
    const start = b * hop
    const end = Math.min(len, start + hop)
    for (let i = start; i < end; i++) {
      const s = Math.abs(ch0[i]!) * 0.5 + Math.abs(ch1 ? ch1[i]! : ch0[i]!) * 0.5
      if (s > max) max = s
    }
    peaks[b] = max
  }
  let peak = 0
  for (let i = 0; i < peaks.length; i++) peak = Math.max(peak, peaks[i]!)
  if (peak > 0) {
    for (let i = 0; i < peaks.length; i++) peaks[i]! /= peak
  }
  return peaks
}

/** Compact waveform of the first ~15 s with a draggable first-beat marker. */
export function FirstBeatWaveform({
  peaks: peaksProp,
  buffer,
  firstBeatMs,
  onChange,
  disabled,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const peaksRef = useRef<Float32Array | null>(null)
  const dragging = useRef(false)

  useEffect(() => {
    if (peaksProp) {
      peaksRef.current = peaksProp
      return
    }
    if (!buffer) {
      peaksRef.current = null
      return
    }
    peaksRef.current = buildPeaks(buffer, 240)
  }, [buffer, peaksProp])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const cssW = canvas.clientWidth || 320
    const cssH = 64
    canvas.width = Math.floor(cssW * dpr)
    canvas.height = Math.floor(cssH * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = '#0B1220'
    ctx.fillRect(0, 0, cssW, cssH)

    const peaks = peaksRef.current
    if (peaks && peaks.length > 0) {
      const mid = cssH / 2
      ctx.fillStyle = '#3d8bfd'
      const barW = cssW / peaks.length
      for (let i = 0; i < peaks.length; i++) {
        const h = Math.max(1, peaks[i]! * (cssH * 0.42))
        ctx.fillRect(i * barW, mid - h, Math.max(1, barW * 0.85), h * 2)
      }
    } else {
      ctx.fillStyle = '#8b9bb4'
      ctx.font = '12px sans-serif'
      ctx.fillText('Нет волны', 8, cssH / 2 + 4)
    }

    const x = Math.min(cssW - 1, Math.max(0, (firstBeatMs / 1000 / WINDOW_SEC) * cssW))
    ctx.strokeStyle = '#f0c14a'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, cssH)
    ctx.stroke()
    ctx.fillStyle = '#f0c14a'
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x - 5, 10)
    ctx.lineTo(x + 5, 10)
    ctx.closePath()
    ctx.fill()
  }, [firstBeatMs, buffer, peaksProp])

  const msFromClientX = (clientX: number) => {
    const canvas = canvasRef.current
    if (!canvas) return firstBeatMs
    const rect = canvas.getBoundingClientRect()
    const x = Math.min(rect.width, Math.max(0, clientX - rect.left))
    return Math.round((x / rect.width) * WINDOW_SEC * 1000)
  }

  return (
    <canvas
      ref={canvasRef}
      className="first-beat-wave"
      height={64}
      aria-label="Первая доля на волне"
      style={{ width: '100%', height: 64, touchAction: 'none', cursor: disabled ? 'default' : 'ew-resize' }}
      onPointerDown={(e) => {
        if (disabled) return
        dragging.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
        onChange(msFromClientX(e.clientX))
      }}
      onPointerMove={(e) => {
        if (!dragging.current || disabled) return
        onChange(msFromClientX(e.clientX))
      }}
      onPointerUp={() => {
        dragging.current = false
      }}
      onPointerCancel={() => {
        dragging.current = false
      }}
    />
  )
}

export const FIRST_BEAT_WAVE_WINDOW_SEC = WINDOW_SEC
