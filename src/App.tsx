// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useState } from 'react'
import { ConfirmDialog } from './components/ConfirmDialog'
import { SetlistTabs } from './components/SetlistTabs'
import { SettingsPanel } from './components/SettingsPanel'
import { SongEditor } from './components/SongEditor'
import { PlaybackProgress } from './components/PlaybackProgress'
import { TrackList } from './components/TrackList'
import { TransportBar } from './components/TransportBar'
import { UpdateDialog } from './components/UpdateDialog'
import { useWakeLock } from './hooks/useWakeLock'
import { AppProvider, useApp } from './store/AppContext'
import { UpdateProvider } from './update/UpdateContext'

function Shell() {
  const { busyMessage, global } = useApp()
  const [settingsOpen, setSettingsOpen] = useState(false)
  useWakeLock(true)

  return (
    <div className="app">
      <TransportBar />
      <PlaybackProgress />
      <SetlistTabs />
      <TrackList />
      <footer className="app__bottom">
        <p className="hint-line">Нажатие — старт · удержание — выбрать файл</p>
        <div className="app__footer">
          <div className="routing-chip">
            {global.swapLR ? 'Выход: L↔R (каналы свапнуты)' : 'Выход: L=клик · R=минус'}
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => setSettingsOpen(true)}>
            Настройки
          </button>
        </div>
      </footer>
      <SongEditor />
      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      {/* Confirm / update must stack above Settings (same base z-index). */}
      <ConfirmDialog />
      <UpdateDialog />
      {busyMessage && (
        <div className="toast" role="status" aria-live="polite">
          <div className="toast__panel">{busyMessage}</div>
        </div>
      )}
    </div>
  )
}

export default function App() {
  return (
    <AppProvider>
      <UpdateProvider>
        <Shell />
      </UpdateProvider>
    </AppProvider>
  )
}
