// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef, useState } from 'react'
import { detectTempoFromAudioBufferAsync } from '../audio/bpmDetect'
import { audioEngine } from '../audio/engine'
import { beatIntervalSec } from '../audio/metronome'
import {
  TIME_SIGNATURE_PRESETS,
  formatTimeSignature,
  resolveChannelMode,
  resolveCountInBars,
  resolveFirstBeatMs,
  resolveMetronomeVolume,
  resolveTimeSignature,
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
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [checking, setChecking] = useState(false)
  const tapSongId = useRef<string | null>(null)
  const checkLoopRef = useRef(false)
  const checkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draftRef = useRef<SongSettings | null>(null)
  /** Bumps when the picked file changes so a slow decode cannot set an old preview. */
  const previewGenRef = useRef(0)

  useEffect(() => {
    setDraft(editingSong)
    setFile(null)
    setPreviewBuffer(null)
    previewGenRef.current += 1
    setTapArmed(false)
    setChecking(false)
    checkLoopRef.current = false
    const bars = editingSong?.countInBars
    setCustomCountIn(bars != null && bars !== 0 && bars !== 1 && bars !== 2)
  }, [editingSong])

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  useEffect(() => {
    return () => {
      checkLoopRef.current = false
      if (checkTimerRef.current) clearTimeout(checkTimerRef.current)
    }
  }, [])

  // Load buffer for waveform when draft has audio
  useEffect(() => {
    let cancelled = false
    const gen = previewGenRef.current
    const load = async () => {
      if (!draft) return
      try {
        if (file) {
          await audioEngine.ensureRunning()
          // Never use the slot cache key for an unsaved File — decode fresh.
          const buf = await audioEngine.decodeFile(await file.arrayBuffer())
          if (!cancelled && gen === previewGenRef.current) setPreviewBuffer(buf)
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
          if (!cancelled && gen === previewGenRef.current) setPreviewBuffer(buf)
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
      // Kick-band analysis to mid-track can take a few seconds — progress keeps UI alive.
      const tempo = await detectTempoFromAudioBufferAsync(buffer, {
        beatsPerBar: ts.numerator,
        onProgress: (p) => {
          setBusy(`${p.phase} (${p.current}/${p.total})`)
        },
      })
      if (!tempo) {
        throw new Error('Не удалось определить BPM — попробуйте другой фрагмент или задайте вручную')
      }
      // Explicit «Определить» always applies BPM + first beat and marks source as auto
      // (unlike silent auto-detect on file assign, which never overwrites manual).
      setDraft((d) =>
        d
          ? {
              ...d,
              durationSec: buffer!.duration,
              bpm: tempo.bpm,
              bpmSource: 'auto',
              firstBeatMs: tempo.firstBeatMs,
              firstBeatSource: 'auto',
              beatOffsetMs: tempo.firstBeatMs,
            }
          : d,
      )
      setBusy(
        `Применено: BPM ${tempo.bpm} (авто), первая доля ${tempo.firstBeatMs} мс`,
      )
      window.setTimeout(() => setBusy(null), 2800)
    } catch (e) {
      setBusy(e instanceof Error ? e.message : 'Ошибка определения BPM')
      window.setTimeout(() => setBusy(null), 3500)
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

  const stopCheckLoop = () => {
    checkLoopRef.current = false
    setChecking(false)
    if (checkTimerRef.current) {
      clearTimeout(checkTimerRef.current)
      checkTimerRef.current = null
    }
    audioEngine.stop()
    setBusy(null)
  }

  const runCheckCycle = async () => {
    const d = draftRef.current
    const buffer = previewBuffer
    if (!d || !buffer || !checkLoopRef.current) return
    if (!d.bpm || d.bpm <= 0) {
      setBusy('Нужен BPM для проверки')
      window.setTimeout(() => setBusy(null), 2000)
      stopCheckLoop()
      return
    }
    try {
      const channelMode = resolveChannelMode(d, global)
      const tsLocal = resolveTimeSignature(d, global)
      const countInBars = resolveCountInBars(d, global)
      const firstMs = resolveFirstBeatMs(d)
      await audioEngine.play(d.id, buffer, {
        bpm: d.bpm,
        firstBeatMs: firstMs,
        countInBars,
        timeSignature: tsLocal,
        channelMode,
        metronomeVolume: resolveMetronomeVolume(d, global),
        // Preview always keeps the click through the short loop
        metronomeDuringSong: true,
        previewBarsAfterFirst: 2,
      })
      const status = audioEngine.getStatus()
      const endsAt =
        status.state === 'playing' ? status.endsAt : audioEngine.getDuration()
      const ctxNow = (await audioEngine.ensureRunning()).currentTime
      const waitMs = Math.max(200, (endsAt - ctxNow) * 1000) + 80
      checkTimerRef.current = setTimeout(() => {
        if (!checkLoopRef.current) return
        void runCheckCycle()
      }, waitMs)
    } catch (e) {
      stopCheckLoop()
      setBusy(e instanceof Error ? e.message : 'Ошибка проверки')
      window.setTimeout(() => setBusy(null), 2500)
    }
  }

  const startCheckLoop = async () => {
    if (checking) {
      stopCheckLoop()
      return
    }
    if (!previewBuffer) {
      setBusy('Нет аудио')
      window.setTimeout(() => setBusy(null), 2000)
      return
    }
    setTapArmed(false)
    checkLoopRef.current = true
    setChecking(true)
    setBusy('Проверка: затакт + 2 такта…')
    await runCheckCycle()
  }

  const nudgeFirstBeat = (deltaMs: number) => {
    setDraft((d) => {
      if (!d) return d
      const cur = resolveFirstBeatMs(d)
      const v = Math.max(0, Math.round(cur + deltaMs))
      return {
        ...d,
        firstBeatMs: v,
        firstBeatSource: 'manual',
        beatOffsetMs: v,
      }
    })
    // If checking, restart soon so the change is audible on the next cycle
    if (checkLoopRef.current) {
      if (checkTimerRef.current) clearTimeout(checkTimerRef.current)
      audioEngine.stop()
      checkTimerRef.current = setTimeout(() => {
        if (checkLoopRef.current) void runCheckCycle()
      }, 60)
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
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              previewGenRef.current += 1
              setPreviewBuffer(null)
              setFile(f)
              if (f) {
                setDraft((d) =>
                  d
                    ? {
                        ...d,
                        audioFileName: f.name,
                        audioByteSize: f.size,
                      }
                    : d,
                )
              }
            }}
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
            disabled={detecting || (!file && !draft.audioBlobId && !previewBuffer)}
            onClick={() => void runDetect()}
          >
            {detecting ? 'Определение…' : 'Определить'}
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
        <p className="hint">
          «Определить» всегда ставит найденный BPM и первую долю (метка «авто»).
          При сохранении нового файла авто-результат не затирает уже введённые
          вручную значения.
        </p>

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
            <button type="button" className="btn btn--ghost" onClick={() => nudgeFirstBeat(-1)}>
              −1 мс
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => nudgeFirstBeat(1)}>
              +1 мс
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => nudgeFirstBeat(-5)}>
              −5 мс
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => nudgeFirstBeat(5)}>
              +5 мс
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => nudgeFirstBeat(-10)}>
              −10 мс
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => nudgeFirstBeat(10)}>
              +10 мс
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => nudgeFirstBeat(-beatMs)}
            >
              −1 доля
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => nudgeFirstBeat(beatMs)}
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
          <label className="check">
            <input
              type="checkbox"
              checked={snapEnabled}
              onChange={(e) => setSnapEnabled(e.target.checked)}
            />
            Прилипание к ударам
          </label>
          <FirstBeatWaveform
            buffer={previewBuffer}
            firstBeatMs={firstBeatMs}
            onChange={setFirstBeatManual}
            disabled={!previewBuffer}
            bpm={draft.bpm}
            beatsPerBar={ts.numerator}
            snapEnabled={snapEnabled}
          />
          <div className="field-row field-row--wrap" style={{ marginTop: 8 }}>
            <button
              type="button"
              className={checking ? 'btn btn--primary' : 'btn btn--ghost'}
              disabled={!previewBuffer || !draft.bpm}
              onClick={() => void startCheckLoop()}
            >
              {checking ? 'Стоп' : 'Проверить'}
            </button>
            {!tapArmed ? (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={checking || (!previewBuffer && !file && !draft.audioBlobId)}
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
            «Проверить» крутит затакт и 2 такта с метрономом — сдвигайте ±1/±5/±10 мс
            на слух. Затакт заканчивается на первой доле.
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
