// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useState } from 'react'
import { detectTempoFromAudioBuffer } from '../audio/bpmDetect'
import { audioEngine } from '../audio/engine'
import {
  TIME_SIGNATURE_PRESETS,
  formatTimeSignature,
  type ChannelMode,
  type SongSettings,
  type TimeSignature,
} from '../audio/types'
import { loadAudioBlob } from '../storage/db'
import { useApp } from '../store/AppContext'

export function SongEditor() {
  const { editingSong, closeEditor, saveEditedSong, clearPad, setBusy, global } = useApp()
  const [draft, setDraft] = useState<SongSettings | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [customCountIn, setCustomCountIn] = useState(false)

  useEffect(() => {
    setDraft(editingSong)
    setFile(null)
    const bars = editingSong?.countInBars
    setCustomCountIn(bars != null && bars !== 0 && bars !== 1 && bars !== 2)
  }, [editingSong])

  if (!draft) return null

  const set = <K extends keyof SongSettings>(key: K, value: SongSettings[K]) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d))
  }

  const setBpmManual = (bpm: number | undefined) => {
    setDraft((d) =>
      d
        ? {
            ...d,
            bpm,
            bpmSource: bpm == null ? undefined : 'manual',
          }
        : d,
    )
  }

  const runDetect = async () => {
    if (detecting) return
    setDetecting(true)
    setBusy('Определение BPM…')
    try {
      let buffer: AudioBuffer | null = null
      if (file) {
        await audioEngine.ensureRunning()
        buffer = await audioEngine.decodeFile(await file.arrayBuffer())
      } else if (draft.audioBlobId) {
        const blob = await loadAudioBlob(draft.audioBlobId)
        if (blob) {
          await audioEngine.ensureRunning()
          buffer = await audioEngine.getBuffer(draft.audioBlobId, await blob.arrayBuffer())
        }
      }
      if (!buffer) throw new Error('Нет аудио для анализа')
      const tempo = detectTempoFromAudioBuffer(buffer)
      if (!tempo) throw new Error('Не удалось определить BPM')
      setDraft((d) =>
        d
          ? {
              ...d,
              bpm: tempo.bpm,
              bpmSource: 'auto',
              beatOffsetMs: tempo.beatOffsetMs,
              durationSec: buffer!.duration,
            }
          : d,
      )
      setBusy(`BPM ${tempo.bpm} (авто)`)
      window.setTimeout(() => setBusy(null), 1800)
    } catch (e) {
      setBusy(e instanceof Error ? e.message : 'Ошибка BPM')
      window.setTimeout(() => setBusy(null), 2500)
    } finally {
      setDetecting(false)
    }
  }

  const countInValue = draft.countInBars ?? global.defaultCountInBars
  const ts = draft.timeSignature ?? global.defaultTimeSignature
  const mode: ChannelMode = draft.channelMode ?? global.defaultChannelMode

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <div className="modal__panel song-editor">
        <header className="modal__head">
          <h2>Трек {draft.padIndex + 1}</h2>
          <button type="button" className="btn btn--ghost" onClick={closeEditor}>
            Закрыть
          </button>
        </header>

        <label className="field">
          <span>Название</span>
          <input
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="Название песни"
            autoFocus
          />
        </label>

        <label className="field">
          <span>Аудиофайл</span>
          <input
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          {(file || draft.audioFileName) && (
            <small className="hint">{file?.name || draft.audioFileName}</small>
          )}
        </label>

        <label className="field">
          <span>
            BPM
            {draft.bpmSource === 'auto' && draft.bpm != null ? (
              <em className="bpm-badge"> авто</em>
            ) : draft.bpmSource === 'manual' ? (
              <em className="bpm-badge bpm-badge--manual"> вручную</em>
            ) : null}
          </span>
          <input
            type="number"
            min={40}
            max={300}
            value={draft.bpm ?? ''}
            placeholder="—"
            onChange={(e) => {
              const v = e.target.value
              setBpmManual(v === '' ? undefined : Number(v) || undefined)
            }}
          />
        </label>
        <div className="field-row field-row--wrap">
          <button
            type="button"
            className="btn btn--ghost"
            disabled={detecting || (!file && !draft.audioBlobId)}
            onClick={() => void runDetect()}
          >
            Определить BPM
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={draft.bpm == null}
            onClick={() =>
              setBpmManual(
                draft.bpm != null
                  ? Math.min(300, Math.round(draft.bpm * 2))
                  : undefined,
              )
            }
          >
            ×2
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={draft.bpm == null}
            onClick={() =>
              setBpmManual(
                draft.bpm != null
                  ? Math.max(40, Math.round(draft.bpm / 2))
                  : undefined,
              )
            }
          >
            ÷2
          </button>
        </div>

        <label className="field">
          <span>Смещение 1-й доли (мс)</span>
          <div className="field-row">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() =>
                set('beatOffsetMs', Math.max(0, (draft.beatOffsetMs ?? 0) - 10))
              }
            >
              −10
            </button>
            <input
              type="number"
              min={0}
              step={1}
              value={draft.beatOffsetMs ?? 0}
              onChange={(e) => set('beatOffsetMs', Math.max(0, Number(e.target.value) || 0))}
            />
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => set('beatOffsetMs', (draft.beatOffsetMs ?? 0) + 10)}
            >
              +10
            </button>
          </div>
        </label>

        <fieldset className="field">
          <legend>Затакт (тактов метронома)</legend>
          <div className="field-row field-row--wrap">
            {[0, 1, 2].map((n) => (
              <button
                key={n}
                type="button"
                className={
                  !customCountIn && countInValue === n ? 'btn btn--primary' : 'btn btn--ghost'
                }
                onClick={() => {
                  setCustomCountIn(false)
                  set('countInBars', n)
                }}
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              className={customCountIn ? 'btn btn--primary' : 'btn btn--ghost'}
              onClick={() => {
                setCustomCountIn(true)
                if (countInValue === 0 || countInValue === 1 || countInValue === 2) {
                  set('countInBars', 3)
                }
              }}
            >
              Своё
            </button>
          </div>
          {customCountIn && (
            <input
              type="number"
              min={0}
              max={16}
              value={draft.countInBars ?? 3}
              onChange={(e) =>
                set('countInBars', Math.max(0, Math.min(16, Number(e.target.value) || 0)))
              }
            />
          )}
        </fieldset>

        <label className="field">
          <span>Размер</span>
          <select
            value={formatTimeSignature(ts)}
            onChange={(e) => {
              const preset = TIME_SIGNATURE_PRESETS.find(
                (p) => formatTimeSignature(p) === e.target.value,
              )
              if (preset) set('timeSignature', { ...preset } as TimeSignature)
            }}
          >
            {TIME_SIGNATURE_PRESETS.map((p) => (
              <option key={formatTimeSignature(p)} value={formatTimeSignature(p)}>
                {formatTimeSignature(p)}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Каналы</span>
          <select
            value={mode}
            onChange={(e) => set('channelMode', e.target.value as ChannelMode)}
          >
            <option value="stereoFile">Стереофайл (клик L / минус R в файле)</option>
            <option value="monoTrackMetronome">
              Минус моно + метроном приложения (метроном L / трек R)
            </option>
          </select>
        </label>

        <label className="field">
          <span>
            Громкость метронома:{' '}
            {Math.round((draft.metronomeVolume ?? global.defaultMetronomeVolume) * 100)}%
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={draft.metronomeVolume ?? global.defaultMetronomeVolume}
            onChange={(e) => set('metronomeVolume', Number(e.target.value))}
          />
        </label>

        <p className="hint editor-note">
          Режим «Стереофайл» — как раньше: клик и минус уже в файле. Режим с метрономом
          приложения сводит трек в моно на один канал, клик генерируется по BPM.
        </p>

        <footer className="modal__foot">
          {draft.audioBlobId && (
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => void clearPad(draft.id)}
            >
              Удалить
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={closeEditor}>
            Отмена
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void saveEditedSong(draft, file)}
            disabled={!draft.audioBlobId && !file}
          >
            Сохранить
          </button>
        </footer>
      </div>
    </div>
  )
}
