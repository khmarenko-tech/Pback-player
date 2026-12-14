// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef, useState } from 'react'
import { detectTempoFromAudioBuffer } from '../audio/bpmDetect'
import { audioEngine } from '../audio/engine'
import { beatIntervalSec } from '../audio/metronome'
import {
  TIME_SIGNATURE_PRESETS,
  formatTimeSignature,
  resolveFirstBeatMs,
  type ChannelMode,
  type SongSettings,
  type TimeSignature,
} from '../audio/types'
import { loadAudioBlob } from '../storage/db'
import { useApp } from '../store/AppContext'
import { FirstBeatWaveform } from './FirstBeatWaveform'

export function SongEditor() {
  const { editingSong, closeEditor, saveEditedSong, clearPad, setBusy, global } = useApp()
  const [draft, setDraft] = useState<SongSettings | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [customCountIn, setCustomCountIn] = useState(false)
  const [previewBuffer, setPreviewBuffer] = useState<AudioBuffer | null>(null)
  const [tapArmed, setTapArmed] = useState(false)
  const tapSongId = useRef<string | null>(null)

  useEffect(() => {
    setDraft(editingSong)
    setFile(null)
    setPreviewBuffer(null)
    setTapArmed(false)
    const bars = editingSong?.countInBars
    setCustomCountIn(bars != null && bars !== 0 && bars !== 1 && bars !== 2)
  }, [editingSong])

  // Load buffer for waveform when draft has audio
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      if (!draft) return
      try {
        if (file) {
          await audioEngine.ensureRunning()
          const buf = await audioEngine.decodeFile(await file.arrayBuffer())
          if (!cancelled) setPreviewBuffer(buf)
          return
        }
        if (draft.audioBlobId) {
          const blob = await loadAudioBlob(draft.audioBlobId)
          if (!blob) return
          await audioEngine.ensureRunning()
          const buf = await audioEngine.getBuffer(
            draft.audioBlobId,
            await blob.arrayBuffer(),
          )
          if (!cancelled) setPreviewBuffer(buf)
        }
      } catch {
        /* ignore preview errors */
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [draft?.audioBlobId, file, draft])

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

  const setFirstBeatManual = (ms: number) => {
    const v = Math.max(0, Math.round(ms))
    setDraft((d) =>
      d
        ? {
            ...d,
            firstBeatMs: v,
            firstBeatSource: 'manual',
            beatOffsetMs: v,
          }
        : d,
    )
  }

  const firstBeatMs = resolveFirstBeatMs(draft)
  const beatMs =
    draft.bpm && draft.bpm > 0 ? beatIntervalSec(draft.bpm) * 1000 : 500

  const runDetect = async () => {
    if (detecting) return
    setDetecting(true)
    setBusy('Определение BPM и первой доли…')
    try {
      let buffer: AudioBuffer | null = previewBuffer
      if (!buffer) {
        if (file) {
          await audioEngine.ensureRunning()
          buffer = await audioEngine.decodeFile(await file.arrayBuffer())
        } else if (draft.audioBlobId) {
          const blob = await loadAudioBlob(draft.audioBlobId)
          if (blob) {
            await audioEngine.ensureRunning()
            buffer = await audioEngine.getBuffer(
              draft.audioBlobId,
              await blob.arrayBuffer(),
            )
          }
        }
      }
      if (!buffer) throw new Error('Нет аудио для анализа')
      setPreviewBuffer(buffer)
      const ts = draft.timeSignature ?? global.defaultTimeSignature
      const tempo = detectTempoFromAudioBuffer(buffer, {
        beatsPerBar: ts.numerator,
      })
      if (!tempo) throw new Error('Не удалось определить BPM')
      setDraft((d) => {
        if (!d) return d
        const next: SongSettings = {
          ...d,
          durationSec: buffer!.duration,
        }
        // BPM: only overwrite when not manual
        if (d.bpmSource !== 'manual') {
          next.bpm = tempo.bpm
          next.bpmSource = 'auto'
        }
        // First beat: only overwrite when not manual
        if (d.firstBeatSource !== 'manual') {
          next.firstBeatMs = tempo.firstBeatMs
          next.firstBeatSource = 'auto'
          next.beatOffsetMs = tempo.firstBeatMs
        }
        return next
      })
      setBusy(
        `BPM ${tempo.bpm}, первая доля ${tempo.firstBeatMs} мс`,
      )
      window.setTimeout(() => setBusy(null), 2000)
    } catch (e) {
      setBusy(e instanceof Error ? e.message : 'Ошибка определения')
      window.setTimeout(() => setBusy(null), 2500)
    } finally {
      setDetecting(false)
    }
  }

  const startTapMode = async () => {
    if (!draft.audioBlobId && !file && !previewBuffer) return
    setBusy('Слушайте и нажмите «Это первая доля» на ударе')
    setTapArmed(true)
    try {
      let buffer = previewBuffer
      if (!buffer && file) {
        await audioEngine.ensureRunning()
        buffer = await audioEngine.decodeFile(await file.arrayBuffer())
        setPreviewBuffer(buffer)
      } else if (!buffer && draft.audioBlobId) {
        const blob = await loadAudioBlob(draft.audioBlobId)
        if (!blob) throw new Error('Файл не найден')
        await audioEngine.ensureRunning()
        buffer = await audioEngine.getBuffer(
          draft.audioBlobId,
          await blob.arrayBuffer(),
        )
        setPreviewBuffer(buffer)
      }
      if (!buffer) throw new Error('Нет аудио')
      const id = draft.id
      tapSongId.current = id
      await audioEngine.play(id, buffer, {
        offsetSec: 0,
        bpm: undefined,
        countInBars: 0,
        channelMode: 'stereoFile',
        firstBeatMs: 0,
        metronomeVolume: 0,
      })
    } catch (e) {
      setTapArmed(false)
      setBusy(e instanceof Error ? e.message : 'Не удалось начать tap')
      window.setTimeout(() => setBusy(null), 2500)
    }
  }

  const captureTap = () => {
    if (!tapArmed) return
    const posMs = Math.round(audioEngine.getPosition() * 1000)
    setFirstBeatManual(posMs)
    audioEngine.stop()
    setTapArmed(false)
    setBusy(`Первая доля: ${posMs} мс (вручную)`)
    window.setTimeout(() => setBusy(null), 1800)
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
            Определить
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

        <fieldset className="field">
          <legend>
            Первая доля
            {draft.firstBeatSource === 'auto' ? (
              <em className="bpm-badge"> авто</em>
            ) : draft.firstBeatSource === 'manual' ? (
              <em className="bpm-badge bpm-badge--manual"> вручную</em>
            ) : null}
          </legend>
          <div className="field-row field-row--wrap">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setFirstBeatManual(firstBeatMs - 10)}
            >
              −10 мс
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setFirstBeatManual(firstBeatMs + 10)}
            >
              +10 мс
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setFirstBeatManual(firstBeatMs - beatMs)}
            >
              −1 доля
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setFirstBeatManual(firstBeatMs + beatMs)}
            >
              +1 доля
            </button>
          </div>
          <label className="field">
            <span>
              {firstBeatMs} мс ({(firstBeatMs / 1000).toFixed(3)} с)
            </span>
            <input
              type="number"
              min={0}
              step={1}
              value={firstBeatMs}
              onChange={(e) => setFirstBeatManual(Number(e.target.value) || 0)}
            />
          </label>
          <FirstBeatWaveform
            buffer={previewBuffer}
            firstBeatMs={Math.min(firstBeatMs, 15_000)}
            onChange={setFirstBeatManual}
            disabled={!previewBuffer}
          />
          <div className="field-row field-row--wrap" style={{ marginTop: 8 }}>
            {!tapArmed ? (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={!previewBuffer && !file && !draft.audioBlobId}
                onClick={() => void startTapMode()}
              >
                Tap: отметить на слух
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                onClick={captureTap}
              >
                Это первая доля
              </button>
            )}
            {tapArmed && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  audioEngine.stop()
                  setTapArmed(false)
                  setBusy(null)
                }}
              >
                Отмена tap
              </button>
            )}
          </div>
          <p className="hint">
            Затакт заканчивается точно на этой доле. Тишина в начале файла
            проигрывается до удара.
          </p>
        </fieldset>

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

        {mode === 'stereoFile' && (
          <label className="check">
            <input
              type="checkbox"
              checked={
                draft.metronomeDuringSong ?? global.defaultMetronomeDuringSong
              }
              onChange={(e) => set('metronomeDuringSong', e.target.checked)}
            />
            Метроном во время песни
          </label>
        )}
        {mode === 'monoTrackMetronome' && (
          <p className="hint">В этом режиме метроном всегда идёт до конца трека.</p>
        )}

        <p className="hint editor-note">
          Режим «Стереофайл» — как раньше: клик и минус уже в файле. Режим с метрономом
          приложения сводит трек в моно на один канал, клик генерируется по BPM и
          выравнивается на первую долю.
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
