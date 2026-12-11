import { useEffect, useMemo, useRef, useState } from 'react'
import { MAX_PAD_COUNT, MIN_PAD_COUNT, clampPadCount } from '../layout/padLayout'
import { exportBundle, importBundle } from '../storage/exportImport'
import { useApp } from '../store/AppContext'
import { useUpdate } from '../update/UpdateContext'

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    global,
    setGlobal,
    setlists,
    activeSetlistId,
    songs,
    selectSetlist,
    addSetlist,
    renameSetlist,
    removeSetlist,
    setPadCount,
    reload,
    setBusy,
  } = useApp()
  const {
    currentVersion,
    checking,
    info: updateInfo,
    check: checkUpdates,
    token,
    tokenLoaded,
    setToken,
    clearToken,
  } = useUpdate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [newName, setNewName] = useState('')
  const [tokenDraft, setTokenDraft] = useState('')
  const [tokenSavedHint, setTokenSavedHint] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !tokenLoaded) return
    setTokenDraft(token)
    setTokenSavedHint(null)
  }, [open, token, tokenLoaded])

  const active = setlists.find((s) => s.id === activeSetlistId)
  const padCount = active?.padCount ?? 12

  const hiddenAssigned = useMemo(() => {
    if (!active) return 0
    const ids = new Set(active.songIds)
    return songs.filter((s) => ids.has(s.id) && s.padIndex >= padCount).length
  }, [active, songs, padCount])

  if (!open) return null

  const onExport = async () => {
    setBusy('Экспорт…')
    try {
      const blob = await exportBundle(activeSetlistId)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `gig-player-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setBusy(null)
    }
  }

  const onImport = async (file: File) => {
    setBusy('Импорт…')
    try {
      await importBundle(file)
      await reload()
      onClose()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Ошибка импорта')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="modal" role="dialog">
      <div className="modal__panel settings">
        <header className="modal__head">
          <h2>Настройки</h2>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Закрыть
          </button>
        </header>

        <section>
          <h3>Выход</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={global.swapLR}
              onChange={(e) => void setGlobal({ swapLR: e.target.checked })}
            />
            Поменять L/R местами
          </label>
          <p className="hint">
            По умолчанию: левый канал телефона = клик, правый = минус (как в файле).
          </p>
          <label className="field">
            <span>Громкость: {Math.round(global.masterVolume * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={global.masterVolume}
              onChange={(e) => void setGlobal({ masterVolume: Number(e.target.value) })}
            />
          </label>
        </section>

        <section>
          <h3>Сцена</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={global.confirmPadSwitch}
              onChange={(e) => void setGlobal({ confirmPadSwitch: e.target.checked })}
            />
            Подтверждать смену песни во время игры
          </label>
        </section>

        <section>
          <h3>Число падов</h3>
          <p className="hint">
            Для текущего сетлиста «{active?.name ?? '—'}». Меньше падов — крупнее кнопки.
            Скрытые назначения не удаляются.
          </p>
          <div className="pad-count">
            <button
              type="button"
              className="btn btn--ghost pad-count__btn"
              aria-label="Меньше падов"
              disabled={!active || padCount <= MIN_PAD_COUNT}
              onClick={() => {
                if (!active) return
                void setPadCount(active.id, padCount - 1)
              }}
            >
              −
            </button>
            <label className="field pad-count__field">
              <span>
                {padCount} {padCount === 1 ? 'пад' : padCount < 5 ? 'пада' : 'падов'}
              </span>
              <input
                type="range"
                min={MIN_PAD_COUNT}
                max={MAX_PAD_COUNT}
                step={1}
                value={padCount}
                disabled={!active}
                onChange={(e) => {
                  if (!active) return
                  void setPadCount(active.id, clampPadCount(Number(e.target.value)))
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn--ghost pad-count__btn"
              aria-label="Больше падов"
              disabled={!active || padCount >= MAX_PAD_COUNT}
              onClick={() => {
                if (!active) return
                void setPadCount(active.id, padCount + 1)
              }}
            >
              +
            </button>
          </div>
          {hiddenAssigned > 0 && (
            <p className="hint hint--warn">
              Скрыто назначенных песен: {hiddenAssigned}. Увеличьте число падов, чтобы снова
              увидеть их — ничего не удалено.
            </p>
          )}
        </section>

        <section>
          <h3>Сетлисты</h3>
          <ul className="setlist-admin">
            {setlists.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={s.id === activeSetlistId ? 'active' : ''}
                  onClick={() => void selectSetlist(s.id)}
                >
                  {s.name}
                </button>
                <input
                  defaultValue={s.name}
                  onBlur={(e) => {
                    const v = e.target.value.trim()
                    if (v && v !== s.name) void renameSetlist(s.id, v)
                  }}
                  aria-label="Переименовать"
                />
                {setlists.length > 1 && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void removeSetlist(s.id)}
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="field-row">
            <input
              placeholder="Новый сетлист"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                if (!newName.trim()) return
                void addSetlist(newName.trim())
                setNewName('')
              }}
            >
              Добавить
            </button>
          </div>
        </section>

        <section>
          <h3>О приложении</h3>
          <p className="hint">Версия {currentVersion}</p>
          <label className="field">
            <span>Ключ GitHub (для проверки обновлений)</span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={tokenDraft}
              placeholder={token ? '•••••••• (сохранён на устройстве)' : 'github_pat_…'}
              onChange={(e) => {
                setTokenDraft(e.target.value)
                setTokenSavedHint(null)
              }}
              onBlur={() => {
                const next = tokenDraft.trim()
                if (next === token) return
                void (async () => {
                  await setToken(next)
                  setTokenSavedHint(next ? 'Ключ сохранён на этом устройстве' : null)
                })()
              }}
            />
          </label>
          <div className="field-row">
            <button
              type="button"
              className="btn btn--ghost"
              disabled={!token && !tokenDraft.trim()}
              onClick={() => {
                setTokenDraft('')
                setTokenSavedHint(null)
                void clearToken()
              }}
            >
              Очистить ключ
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={checking}
              onClick={() => checkUpdates(true)}
            >
              {checking ? 'Проверка…' : 'Проверить обновления'}
            </button>
          </div>
          <p className="hint">
            Ключ хранится только на телефоне, не попадает в экспорт и никуда не отправляется,
            кроме api.github.com. Нужен fine-grained PAT с Contents: Read для Pback-player.
          </p>
          {tokenSavedHint && <p className="hint">{tokenSavedHint}</p>}
          {updateInfo && <p className="hint hint--warn">{updateInfo}</p>}
        </section>

        <section>
          <h3>Резервная копия</h3>
          <div className="field-row">
            <button type="button" className="btn btn--primary" onClick={() => void onExport()}>
              Экспорт
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => fileRef.current?.click()}>
              Импорт
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void onImport(f)
              }}
            />
          </div>
        </section>
      </div>
    </div>
  )
}
