// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useApp } from '../store/AppContext'

export function ConfirmDialog() {
  const { pendingConfirm, songs, confirmSwitch, cancelSwitch } = useApp()
  if (!pendingConfirm) return null
  const song = songs.find((s) => s.id === pendingConfirm.songId)

  return (
    <div className="modal modal--elevated" role="alertdialog" aria-modal="true">
      <div className="modal__panel confirm">
        <h2>Переключить трек?</h2>
        <p>
          Сейчас играет другая песня. Запустить «{song?.name ?? 'трек'}»?
        </p>
        <footer className="modal__foot">
          <button type="button" className="btn btn--ghost" onClick={cancelSwitch}>
            Отмена
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void confirmSwitch()}>
            Запустить
          </button>
        </footer>
      </div>
    </div>
  )
}
