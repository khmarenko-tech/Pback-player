// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { audioEngine } from '../audio/engine'
import { useApp } from '../store/AppContext'

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return ''
  const s = Math.floor(sec)
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r.toString().padStart(2, '0')}`
}

export function TrackList() {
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
  const slotCount = setlist?.padCount ?? 12
  const songIds = new Set(setlist?.songIds ?? [])
  const bySlot = new Map(
    songs.filter((s) => songIds.has(s.id)).map((s) => [s.padIndex, s]),
  )

  const playingId = engineStatus.state === 'playing' ? engineStatus.songId : null
  const [playPct, setPlayPct] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<number, HTMLButtonElement>())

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

  // Keep playing / next row in view
  useEffect(() => {
    let target: number | null = null
    if (playingId) {
      const song = songs.find((s) => s.id === playingId)
      if (song) target = song.padIndex
    } else if (highlightPad != null) {
      target = highlightPad
    }
    if (target == null) return
    const el = rowRefs.current.get(target)
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [playingId, highlightPad, songs])

  return (
    <div className="track-list" ref={listRef} role="list">
      {Array.from({ length: slotCount }, (_, i) => {
        const song = bySlot.get(i)
        const missing = Boolean(
          song && (song.audioMissing || (song.audioFileName && !song.audioBlobId)),
        )
        const playable = Boolean(song?.audioBlobId && !song.audioMissing)
        const isPlaying = Boolean(song && song.id === playingId)
        const isNext = highlightPad === i && !isPlaying
        const cached =
          playable && song?.audioBlobId != null
            ? audioEngine.getCachedDuration(song.audioBlobId)
            : null
        const duration =
          song?.durationSec ?? (cached != null ? cached : null)

        return (
          <button
            key={i}
            type="button"
            role="listitem"
            ref={(node) => {
              if (node) rowRefs.current.set(i, node)
              else rowRefs.current.delete(i)
            }}
            className={[
              'track-row',
              playable ? 'track-row--filled' : 'track-row--empty',
              missing ? 'track-row--missing' : '',
              isPlaying ? 'track-row--playing' : '',
              isNext ? 'track-row--next' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={
              isPlaying
                ? ({ ['--row-progress' as string]: `${playPct * 100}%` } as CSSProperties)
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
            {isPlaying && <span className="track-row__progress" aria-hidden />}
            <span className="track-row__num">{i + 1}</span>
            <span className="track-row__body">
              <span className="track-row__title">
                {song?.name?.trim()
                  || (playable ? 'Без названия' : missing ? song?.audioFileName || 'Без файла' : 'Пусто')}
              </span>
              {missing && (
                <span className="track-row__hint">
                  Файл не найден — удерживайте, чтобы выбрать
                </span>
              )}
              {(isPlaying || isNext) && (
                <span
                  className={
                    isPlaying
                      ? 'track-row__badge'
                      : 'track-row__badge track-row__badge--next'
                  }
                >
                  {isPlaying ? 'Играет' : 'Далее'}
                </span>
              )}
            </span>
            <span className="track-row__duration">
              {duration != null && duration > 0 ? formatDuration(duration) : ''}
            </span>
          </button>
        )
      })}
    </div>
  )
}
