// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { Capacitor } from '@capacitor/core'
import { useMemo, useRef, useState } from 'react'
import { UPDATES_ENABLED } from '../distribution'
import { MAX_PAD_COUNT, MIN_PAD_COUNT, clampPadCount } from '../layout/padLayout'
import { canUseFolderAccess } from '../native/folderAccess'
import {
  exportAndSaveToDownloads,
  exportAndShare,
  importBundle,
} from '../storage/exportImport'
import { relinkAudioFromFolder } from '../storage/relinkAudio'
import { useApp } from '../store/AppContext'
import { useUpdate } from '../update/UpdateContext'

function showBusy(
  setBusy: (msg: string | null) => void,
  message: string,
  ms = 2800,
): void {
  setBusy(message)
  window.setTimeout(() => setBusy(null), ms)
}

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
    patchSongs,
  } = useApp()
  const {
    currentVersion,
    checking,
    info: updateInfo,
    checkFailed,
    check: checkUpdates,
    openReleasesPage,
  } = useUpdate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [newName, setNewName] = useState('')
  const [showLicenses, setShowLicenses] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const isNative = Capacitor.isNativePlatform()

  const active = setlists.find((s) => s.id === activeSetlistId)
  const padCount = active?.padCount ?? 12

  const hiddenAssigned = useMemo(() => {
    if (!active) return 0
    const ids = new Set(active.songIds)
    return songs.filter((s) => ids.has(s.id) && s.padIndex >= padCount).length
  }, [active, songs, padCount])

  if (!open) return null

  const onExportShare = async () => {
    if (backupBusy) return
    setBackupBusy(true)
    setBusy('Экспорт…')
    try {
      const result = await exportAndShare(activeSetlistId, (p) => setBusy(p.label))
      if (result.mode === 'share') {
        showBusy(setBusy, 'Готово: выберите, куда сохранить копию')
      } else {
        showBusy(setBusy, `Файл сохранён: ${result.fileName}`)
      }
    } catch (e) {
      showBusy(
        setBusy,
        e instanceof Error ? `Ошибка экспорта: ${e.message}` : 'Ошибка экспорта',
        4000,
      )
    } finally {
      setBackupBusy(false)
    }
  }

  const onExportDownloads = async () => {
    if (backupBusy) return
    setBackupBusy(true)
    setBusy('Экспорт…')
    try {
      const result = await exportAndSaveToDownloads(activeSetlistId, (p) => setBusy(p.label))
      showBusy(setBusy, `Сохранено в Загрузки: ${result.fileName}`)
    } catch (e) {
      showBusy(
        setBusy,
        e instanceof Error ? `Ошибка сохранения: ${e.message}` : 'Ошибка сохранения',
        4000,
      )
    } finally {
      setBackupBusy(false)
    }
  }

  const runRelink = async () => {
    setBusy('Выбор папки…')
    const result = await relinkAudioFromFolder((p) => setBusy(p.label))
    patchSongs(result.updatedSongs)
    await reload()
    showBusy(setBusy, `Найдено ${result.found} из ${result.needed}`, 3500)
  }

  const onRelink = async () => {
    if (backupBusy) return
    setBackupBusy(true)
    try {
      await runRelink()
    } catch (e) {
      showBusy(
        setBusy,
        e instanceof Error ? `Ошибка привязки: ${e.message}` : 'Ошибка привязки',
        4000,
      )
    } finally {
      setBackupBusy(false)
    }
  }

  const onImport = async (file: File) => {
    if (backupBusy) return
    setBackupBusy(true)
    setBusy('Импорт…')
    try {
      const result = await importBundle(file, (p) => setBusy(p.label))
      await reload()
      if (result.needsRelink && canUseFolderAccess()) {
        setBusy(
          `Импорт настроек: привяжите файлы (${result.missingAudioCount}). Выберите папку…`,
        )
        try {
          await runRelink()
        } catch (e) {
          showBusy(
            setBusy,
            e instanceof Error
              ? `Импорт есть, привязка не удалась: ${e.message}`
              : 'Импорт есть, привязка отменена',
            4500,
          )
        }
        onClose()
        return
      }
      onClose()
      if (result.needsRelink) {
        showBusy(
          setBusy,
          `Импорт выполнен. Не хватает файлов: ${result.missingAudioCount}. Удерживайте слот или «Найти файлы в папке».`,
          4500,
        )
      } else {
        showBusy(setBusy, 'Импорт выполнен')
      }
    } catch (e) {
      showBusy(
        setBusy,
        e instanceof Error ? `Ошибка импорта: ${e.message}` : 'Ошибка импорта',
        4000,
      )
    } finally {
      setBackupBusy(false)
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
            Стереофайл: клик L / минус R в файле. Режим «минус + метроном»: метроном L /
            трек R. Свап меняет каналы в обоих режимах.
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
          <h3>Метроном и затакт (по умолчанию)</h3>
          <p className="hint">
            Значения для слотов без своих настроек. В редакторе трека можно переопределить.
          </p>
          <label className="field">
            <span>Каналы по умолчанию</span>
            <select
              value={global.defaultChannelMode}
              onChange={(e) =>
                void setGlobal({
                  defaultChannelMode: e.target.value as
                    | 'stereoFile'
                    | 'monoTrackMetronome',
                })
              }
            >
              <option value="stereoFile">Стереофайл (клик в файле)</option>
              <option value="monoTrackMetronome">Минус моно + метроном приложения</option>
            </select>
          </label>
          <label className="field">
            <span>Затакт (тактов): {global.defaultCountInBars}</span>
            <input
              type="range"
              min={0}
              max={8}
              step={1}
              value={global.defaultCountInBars}
              onChange={(e) =>
                void setGlobal({ defaultCountInBars: Number(e.target.value) })
              }
            />
          </label>
          <label className="field">
            <span>Размер по умолчанию</span>
            <select
              value={`${global.defaultTimeSignature.numerator}/${global.defaultTimeSignature.denominator}`}
              onChange={(e) => {
                const [n, d] = e.target.value.split('/').map(Number)
                if (n && d) {
                  void setGlobal({
                    defaultTimeSignature: { numerator: n, denominator: d },
                  })
                }
              }}
            >
              <option value="4/4">4/4</option>
              <option value="3/4">3/4</option>
              <option value="6/8">6/8</option>
              <option value="2/4">2/4</option>
            </select>
          </label>
          <label className="field">
            <span>
              Громкость метронома:{' '}
              {Math.round(global.defaultMetronomeVolume * 100)}%
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={global.defaultMetronomeVolume}
              onChange={(e) =>
                void setGlobal({ defaultMetronomeVolume: Number(e.target.value) })
              }
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={global.defaultMetronomeDuringSong}
              onChange={(e) =>
                void setGlobal({ defaultMetronomeDuringSong: e.target.checked })
              }
            />
            Метроном во время песни (для режима «Стереофайл»)
          </label>
          <p className="hint">
            В режиме «минус + метроном» клик всегда идёт до конца трека на полной
            громкости. Для стереофайла — только затакт, если галочка выключена.
          </p>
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
          <h3>Количество треков в сете</h3>
          <p className="hint">
            Для текущего сетлиста «{active?.name ?? '—'}». Уменьшение скрывает лишние
            слоты; назначения не удаляются.
          </p>
          <div className="pad-count">
            <button
              type="button"
              className="btn btn--ghost pad-count__btn"
              aria-label="Меньше треков"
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
                {padCount}{' '}
                {padCount === 1 ? 'трек' : padCount < 5 ? 'трека' : 'треков'}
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
              aria-label="Больше треков"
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
              Скрыто назначенных песен: {hiddenAssigned}. Увеличьте количество треков,
              чтобы снова увидеть их — ничего не удалено.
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
          <p className="hint">Playback-player · версия {currentVersion}</p>
          <p className="hint">© 2026 khmarenko-tech. Все права защищены.</p>
          {UPDATES_ENABLED && (
            <>
              <button
                type="button"
                className="btn btn--primary"
                disabled={checking}
                onClick={() => checkUpdates(true)}
              >
                {checking ? 'Проверка…' : 'Проверить обновления'}
              </button>
              {updateInfo && <p className="hint hint--warn">{updateInfo}</p>}
              {checkFailed && (
                <button
                  type="button"
                  className="btn btn--ghost"
                  style={{ marginTop: 10 }}
                  onClick={openReleasesPage}
                >
                  Открыть страницу выпусков
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="btn btn--ghost"
            style={{ marginTop: 10 }}
            onClick={() => setShowLicenses((v) => !v)}
          >
            {showLicenses ? 'Скрыть лицензии' : 'Лицензии сторонних библиотек'}
          </button>
          {showLicenses && (
            <pre className="update-notes license-notes">
              {`Проприетарный код Playback-player — см. LICENSE.
Ниже — уведомления о сторонних зависимостях (их лицензии
требуют указания авторства). Полный список: THIRD_PARTY_NOTICES.md
в репозитории.

@capacitor/* — MIT
@capacitor/share — MIT
@capacitor-community/keep-awake — MIT
@fontsource/manrope — OFL-1.1
@fontsource/oswald — OFL-1.1
idb — ISC
react / react-dom — MIT
vite / vitest / typescript и прочие инструменты сборки — MIT/Apache-2.0
(см. THIRD_PARTY_NOTICES.md)`}
            </pre>
          )}
        </section>

        <section>
          <h3>Резервная копия</h3>
          <p className="hint">
            Экспорт сохраняет только настройки и сетлисты (без аудио, файл маленький).
            После импорта на новом устройстве привяжите папку с минусовками по именам
            файлов.
          </p>
          <div className="field-row field-row--wrap">
            <button
              type="button"
              className="btn btn--primary"
              disabled={backupBusy}
              onClick={() => void onExportShare()}
            >
              {isNative ? 'Экспорт (Поделиться)' : 'Экспорт'}
            </button>
            {isNative && (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={backupBusy}
                onClick={() => void onExportDownloads()}
              >
                Сохранить в Загрузки
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost"
              disabled={backupBusy}
              onClick={() => fileRef.current?.click()}
            >
              Импорт
            </button>
            {canUseFolderAccess() && (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={backupBusy}
                onClick={() => void onRelink()}
              >
                Найти файлы в папке
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json,text/json,*/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void onImport(f)
              }}
            />
          </div>
        </section>
      </div>
    </div>
  )
}
