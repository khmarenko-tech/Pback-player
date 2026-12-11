// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef, useState } from 'react'
import { audioEngine } from '../audio/engine'
import { useApp } from '../store/AppContext'

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const s = Math.floor(sec)
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r.toString().padStart(2, '0')}`
}

/**
 * Stage-visible scrubber. Polls the engine locally (~8 Hz) so React status
 * listeners are not spammed and audio is never driven from the UI timer.
 */
export function PlaybackProgress() {
  const { engineStatus, songs } = useApp()
  const [pos, setPos] = useState(0)
  const [duration, setDuration] = useState(0)
  const dragging = useRef(false)
  const dragValue = useRef(0)

  const playing = engineStatus.state === 'playing'
  const song =
    playing && engineStatus.state === 'playing'
      ? songs.find((s) => s.id === engineStatus.songId)
      : null

  useEffect(() => {
    if (!playing) {
      setPos(0)
      setDuration(0)
      return
    }
    setDuration(audioEngine.getDuration())
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (dragging.current) return
      // ~8 updates/sec
      if (t - last < 125) return
      last = t
      setPos(audioEngine.getPosition())
      setDuration(audioEngine.getDuration())
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, engineStatus.state === 'playing' ? engineStatus.songId : null])

  const remaining = Math.max(0, duration - pos)
  const pct = duration > 0 ? Math.min(100, Math.max(0, (pos / duration) * 100)) : 0

  const onSeek = (value: number) => {
    void audioEngine.seek(value)
    setPos(value)
  }

  return (
    <div
      className={`playback-progress${playing ? ' playback-progress--active' : ''}`}
      aria-label="Прогресс воспроизведения"
    >
      <div className="playback-progress__title">
        {playing && song ? song.name || 'Без названия' : 'Нет воспроизведения'}
      </div>
      <div className="playback-progress__row">
        <span className="playback-progress__time">{formatTime(pos)}</span>
        <input
          className="playback-progress__slider"
          type="range"
          min={0}
          max={duration || 1}
          step={0.01}
          value={playing ? pos : 0}
          disabled={!playing || duration <= 0}
          style={{ ['--progress' as string]: `${pct}%` }}
          onPointerDown={() => {
            dragging.current = true
          }}
          onPointerUp={(e) => {
            dragging.current = false
            onSeek(Number((e.target as HTMLInputElement).value))
          }}
          onChange={(e) => {
            const v = Number(e.target.value)
            dragValue.current = v
            setPos(v)
          }}
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={pos}
          aria-label="Позиция трека"
        />
        <span className="playback-progress__time">−{formatTime(remaining)}</span>
      </div>
    </div>
  )
}
