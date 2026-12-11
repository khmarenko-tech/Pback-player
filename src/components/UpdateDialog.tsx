// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { UPDATES_ENABLED } from '../distribution'
import { useUpdate } from '../update/UpdateContext'

export function UpdateDialog() {
  const {
    offer,
    later,
    download,
    installing,
    info,
    checkFailed,
    openReleasesPage,
    currentVersion,
  } = useUpdate()
  if (!UPDATES_ENABLED || !offer) return null

  return (
    <div className="modal modal--elevated" role="alertdialog" aria-labelledby="update-title">
      <div className="modal__panel confirm">
        <h2 id="update-title">Вышла новая версия {offer.version}</h2>
        <p>Сейчас установлена {currentVersion}.</p>
        {offer.notes ? (
          <pre className="update-notes">{offer.notes}</pre>
        ) : (
          <p className="hint">
            Файл скачается с GitHub Releases и откроется в установщике системы.
          </p>
        )}
        {info && <p className="hint hint--warn">{info}</p>}
        <footer className="modal__foot">
          <button type="button" className="btn btn--ghost" onClick={later} disabled={installing}>
            Позже
          </button>
          {checkFailed ? (
            <button type="button" className="btn btn--primary" onClick={openReleasesPage}>
              Открыть страницу выпусков
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--primary"
              onClick={download}
              disabled={installing}
            >
              {installing ? 'Скачиваю…' : 'Скачать'}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
