// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { audioEngine } from '../audio/engine'
import { bestPadGrid, padTypeScale } from '../layout/padLayout'
import { useApp } from '../store/AppContext'

export function PadGrid() {
  const {
    setlists,
    activeSetlistId,
    songs,
    highlightPad,
    engineStatus,
    triggerPad,
    openEditor,
  } = useApp()

  const setlist = setlists.find((s) => s.id === activeSetlistId)
  const padCount = setlist?.padCount ?? 12
  const songIds = new Set(setlist?.songIds ?? [])

  const byPad = new Map(
    songs.filter((s) => songIds.has(s.id)).map((s) => [s.padIndex, s]),
  )

  const playingId = engineStatus.state === 'playing' ? engineStatus.songId : null
  const [playPct, setPlayPct] = useState(0)

  useEffect(() => {
    if (!playingId) {
      setPlayPct(0)
      return
    }
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (t - last < 125) return
      last = t
      const dur = audioEngine.getDuration()
      const pos = audioEngine.getPosition()
      setPlayPct(dur > 0 ? Math.min(1, Math.max(0, pos / dur)) : 0)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playingId])

  const hostRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState({ cols: 3, rows: 4, cellSize: 120 })

  useEffect(() => {
    const el = hostRef.current
    if (!el) return

    const measure = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      const g = bestPadGrid(padCount, w, h, 10)
      setLayout({ cols: g.cols, rows: g.rows, cellSize: g.cellSize })
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('orientationchange', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('orientationchange', measure)
    }
  }, [padCount])

  const type = padTypeScale(layout.cellSize || 120)

  return (
    <div
      ref={hostRef}
      className="pad-grid"
      style={
        {
          gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
          '--pad-index': `${type.indexPx}px`,
          '--pad-name': `${type.namePx}px`,
          '--pad-meta': `${type.metaPx}px`,
          '--pad-pad': `${type.padPx}px`,
          '--pad-radius': `${type.radiusPx}px`,
        } as CSSProperties
      }
    >
      {Array.from({ length: padCount }, (_, i) => {
        const song = byPad.get(i)
        const isPlaying = song && song.id === playingId
        const isNext = highlightPad === i && !isPlaying
        return (
          <button
            key={i}
            type="button"
            className={[
              'pad',
              song ? 'pad--filled' : 'pad--empty',
              isPlaying ? 'pad--playing' : '',
              isNext ? 'pad--next' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={
              isPlaying
                ? ({ ['--pad-progress' as string]: `${playPct * 100}%` } as CSSProperties)
                : undefined
            }
            onClick={() => void triggerPad(i)}
            onContextMenu={(e) => {
              e.preventDefault()
              openEditor(i)
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              const timer = window.setTimeout(() => openEditor(i), 550)
              const clear = () => window.clearTimeout(timer)
              e.currentTarget.addEventListener('pointerup', clear, { once: true })
              e.currentTarget.addEventListener('pointerleave', clear, { once: true })
              e.currentTarget.addEventListener('pointercancel', clear, { once: true })
            }}
          >
            {isPlaying && <span className="pad__progress" aria-hidden />}
            <div className="pad__top">
              <span className="pad__index">{i + 1}</span>
              {isPlaying && <span className="pad__badge">Играет</span>}
              {isNext && <span className="pad__badge pad__badge--next">Далее</span>}
            </div>
            <span className="pad__name">{song?.name || 'Пусто'}</span>
            {song?.bpm != null && <span className="pad__meta">{song.bpm} BPM</span>}
          </button>
        )
      })}
    </div>
  )
}
