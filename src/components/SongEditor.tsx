// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useState } from 'react'
import type { SongSettings } from '../audio/types'
import { useApp } from '../store/AppContext'

export function SongEditor() {
  const { editingSong, closeEditor, saveEditedSong, clearPad } = useApp()
  const [draft, setDraft] = useState<SongSettings | null>(null)
  const [file, setFile] = useState<File | null>(null)

  useEffect(() => {
    setDraft(editingSong)
    setFile(null)
  }, [editingSong])

  if (!draft) return null

  const set = <K extends keyof SongSettings>(key: K, value: SongSettings[K]) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d))
  }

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
          <span>Стерео-файл (клик L + минус R)</span>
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
          <span>BPM (только подпись, необязательно)</span>
          <input
            type="number"
            min={40}
            max={300}
            value={draft.bpm ?? ''}
            placeholder="—"
            onChange={(e) => {
              const v = e.target.value
              set('bpm', v === '' ? undefined : Number(v) || undefined)
            }}
          />
        </label>

        <p className="hint editor-note">
          Файл должен быть стерео: клик жёстко влево (L), минус жёстко вправо (R).
          Приложение играет каналы как есть, без сведения в моно.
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
