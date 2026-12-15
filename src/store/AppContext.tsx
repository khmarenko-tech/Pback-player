// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { detectTempoFromAudioBufferAsync } from '../audio/bpmDetect'
import { audioEngine, type EngineStatus } from '../audio/engine'
import {
  DEFAULT_GLOBAL,
  createEmptySong,
  type GlobalSettings,
  type Setlist,
  type SongSettings,
} from '../audio/types'
import { clampPadCount } from '../layout/padLayout'
import { isCurrentGeneration, planAudioReplace } from '../storage/audioReplace'
import {
  deleteAudioBlob,
  deleteSetlist,
  deleteSong,
  ensureDefaultData,
  loadAudioBlob,
  saveAudioBlob,
  saveGlobalSettings,
  saveSetlist,
  saveSong,
  setActiveSetlistId,
} from '../storage/db'

type AppState = {
  ready: boolean
  songs: SongSettings[]
  setlists: Setlist[]
  activeSetlistId: string
  global: GlobalSettings
  engineStatus: EngineStatus
  highlightPad: number | null
  pendingConfirm: { songId: string; padIndex: number } | null
  editingSong: SongSettings | null
  busyMessage: string | null
}

type AppActions = {
  setGlobal: (g: Partial<GlobalSettings>) => Promise<void>
  selectSetlist: (id: string) => Promise<void>
  addSetlist: (name: string) => Promise<void>
  renameSetlist: (id: string, name: string) => Promise<void>
  removeSetlist: (id: string) => Promise<void>
  reorderSetlists: (ids: string[]) => Promise<void>
  /** Change visible pad count for a setlist. Never deletes songs (extras are hidden). */
  setPadCount: (setlistId: string, count: number) => Promise<void>
  openEditor: (padIndex: number) => void
  closeEditor: () => void
  saveEditedSong: (song: SongSettings, file?: File | null) => Promise<void>
  clearPad: (songId: string) => Promise<void>
  triggerPad: (padIndex: number) => Promise<void>
  confirmSwitch: () => Promise<void>
  cancelSwitch: () => void
  stop: () => void
  reload: () => Promise<void>
  setBusy: (msg: string | null) => void
  /** Merge updated songs into state (e.g. after folder relink). */
  patchSongs: (updated: SongSettings[]) => void
}

const Ctx = createContext<(AppState & AppActions) | null>(null)

function nextPadAfter(
  setlist: Setlist | undefined,
  songs: SongSettings[],
  currentPad: number | null,
): number | null {
  if (!setlist) return currentPad
  const visibleLimit = setlist.padCount
  const ordered = setlist.songIds
    .map((id) => songs.find((s) => s.id === id))
    .filter((s): s is SongSettings => s != null && s.padIndex < visibleLimit)
    .sort((a, b) => a.padIndex - b.padIndex)
  if (ordered.length === 0) return null
  if (currentPad == null) return ordered[0]!.padIndex
  const idx = ordered.findIndex((s) => s.padIndex === currentPad)
  if (idx >= 0 && idx < ordered.length - 1) return ordered[idx + 1]!.padIndex
  return currentPad
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [songs, setSongs] = useState<SongSettings[]>([])
  const [setlists, setSetlists] = useState<Setlist[]>([])
  const [activeSetlistId, setActive] = useState('')
  const [global, setGlobalState] = useState<GlobalSettings | null>(null)
  const [engineStatus, setEngineStatus] = useState<EngineStatus>({ state: 'idle' })
  const [highlightPad, setHighlightPad] = useState<number | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<{
    songId: string
    padIndex: number
  } | null>(null)
  const [editingSong, setEditingSong] = useState<SongSettings | null>(null)
  const [busyMessage, setBusy] = useState<string | null>(null)

  const songsRef = useRef(songs)
  const setlistsRef = useRef(setlists)
  const activeRef = useRef(activeSetlistId)
  const highlightRef = useRef(highlightPad)
  const wasPlayingRef = useRef(false)
  /** Bumps on every save so a slower BPM detect from an older replace cannot overwrite. */
  const saveGenerationRef = useRef(0)

  songsRef.current = songs
  setlistsRef.current = setlists
  activeRef.current = activeSetlistId
  highlightRef.current = highlightPad

  const reload = useCallback(async () => {
    const data = await ensureDefaultData()
    setSongs(data.songs)
    setSetlists(data.setlists)
    setActive(data.activeSetlistId)
    setGlobalState(data.global)
    audioEngine.applyGlobal(data.global)
    setReady(true)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  // Warm-decode audio for the active setlist (lower tap-to-sound latency)
  useEffect(() => {
    if (!ready || !activeSetlistId) return
    const setlist = setlists.find((s) => s.id === activeSetlistId)
    if (!setlist) return
    let cancelled = false
    void (async () => {
      try {
        await audioEngine.ensureRunning()
      } catch {
        return
      }
      for (const id of setlist.songIds) {
        if (cancelled) return
        const song = songs.find((s) => s.id === id)
        if (!song?.audioBlobId) continue
        try {
          const blob = await loadAudioBlob(song.audioBlobId)
          if (!blob || cancelled) continue
          await audioEngine.getBuffer(song.audioBlobId, await blob.arrayBuffer())
        } catch {
          /* skip bad file */
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ready, activeSetlistId, setlists, songs])

  useEffect(() => {
    return audioEngine.onStatus((s) => {
      const prevPlaying = wasPlayingRef.current
      const nowPlaying = s.state === 'playing'
      wasPlayingRef.current = nowPlaying
      setEngineStatus(s)

      if (prevPlaying && s.state === 'idle') {
        const setlist = setlistsRef.current.find((x) => x.id === activeRef.current)
        setHighlightPad(nextPadAfter(setlist, songsRef.current, highlightRef.current))
      }
    })
  }, [])

  const activeSetlist = useMemo(
    () => setlists.find((s) => s.id === activeSetlistId) ?? null,
    [setlists, activeSetlistId],
  )

  const songsByPad = useMemo(() => {
    const map = new Map<number, SongSettings>()
    if (!activeSetlist) return map
    for (const id of activeSetlist.songIds) {
      const song = songs.find((s) => s.id === id)
      if (song) map.set(song.padIndex, song)
    }
    return map
  }, [songs, activeSetlist])

  const setGlobal = useCallback(async (partial: Partial<GlobalSettings>) => {
    setGlobalState((prev) => {
      if (!prev) return prev
      const next = { ...prev, ...partial }
      void saveGlobalSettings(next)
      audioEngine.applyGlobal(next)
      return next
    })
  }, [])

  const selectSetlist = useCallback(async (id: string) => {
    await setActiveSetlistId(id)
    setActive(id)
    setHighlightPad(null)
    audioEngine.stop()
  }, [])

  const addSetlist = useCallback(async (name: string) => {
    const sl: Setlist = {
      id: crypto.randomUUID(),
      name,
      songIds: [],
      padCount: 12,
    }
    await saveSetlist(sl)
    setSetlists((prev) => [...prev, sl])
  }, [])

  const renameSetlist = useCallback(async (id: string, name: string) => {
    setSetlists((prev) => {
      const next = prev.map((s) => (s.id === id ? { ...s, name } : s))
      const found = next.find((s) => s.id === id)
      if (found) void saveSetlist(found)
      return next
    })
  }, [])

  const removeSetlist = useCallback(
    async (id: string) => {
      if (setlists.length <= 1) return
      await deleteSetlist(id)
      const remaining = setlists.filter((s) => s.id !== id)
      setSetlists(remaining)
      if (activeSetlistId === id && remaining[0]) {
        await selectSetlist(remaining[0].id)
      }
    },
    [setlists, activeSetlistId, selectSetlist],
  )

  const reorderSetlists = useCallback(async (ids: string[]) => {
    setSetlists((prev) => {
      const map = new Map(prev.map((s) => [s.id, s]))
      return ids.map((id) => map.get(id)!).filter(Boolean)
    })
  }, [])

  const setPadCount = useCallback(async (setlistId: string, count: number) => {
    const nextCount = clampPadCount(count)
    setSetlists((prev) => {
      const next = prev.map((s) =>
        s.id === setlistId ? { ...s, padCount: nextCount } : s,
      )
      const found = next.find((s) => s.id === setlistId)
      if (found) void saveSetlist(found)
      return next
    })
    // Songs on pads beyond nextCount stay in storage — only hidden in the UI.
  }, [])

  const openEditor = useCallback(
    (padIndex: number) => {
      const existing = songsByPad.get(padIndex)
      setEditingSong(existing ?? createEmptySong(padIndex))
    },
    [songsByPad],
  )

  const closeEditor = useCallback(() => setEditingSong(null), [])

  const saveEditedSong = useCallback(
    async (song: SongSettings, file?: File | null) => {
      const gen = ++saveGenerationRef.current
      setBusy('Сохранение…')
      try {
        let next = { ...song }
        if (file) {
          // Always a new blob id: reusing the old key left AudioBuffer cache
          // serving the previous decode after IDB was overwritten («старый трек»).
          const { newBlobId, previousBlobId } = planAudioReplace(next.audioBlobId)
          audioEngine.invalidateBuffer(previousBlobId)
          audioEngine.invalidateBuffer(newBlobId)
          if (audioEngine.getPlayingSongId() === next.id) {
            audioEngine.stop()
          }
          await saveAudioBlob(newBlobId, file, file.name, file.type || 'audio/mpeg')
          if (previousBlobId && previousBlobId !== newBlobId) {
            await deleteAudioBlob(previousBlobId)
          }
          next = {
            ...next,
            audioBlobId: newBlobId,
            audioFileName: file.name,
            audioByteSize: file.size,
            audioMissing: false,
          }
        }
        if (!next.name.trim()) {
          next.name =
            next.audioFileName?.replace(/\.[^.]+$/, '') || `Трек ${next.padIndex + 1}`
        }

        // Warm decode + remember duration; auto-BPM only if user never set manual BPM
        if (next.audioBlobId) {
          const blob = await loadAudioBlob(next.audioBlobId)
          if (blob) {
            await audioEngine.ensureRunning()
            // Ensure we never hit a stale entry for this key
            audioEngine.invalidateBuffer(next.audioBlobId)
            const buffer = await audioEngine.getBuffer(
              next.audioBlobId,
              await blob.arrayBuffer(),
            )
            if (!isCurrentGeneration(gen, saveGenerationRef.current)) return
            next = { ...next, durationSec: buffer.duration }
            if (file) {
              setBusy('Определение BPM…')
              const beatsPerBar =
                next.timeSignature?.numerator ??
                global?.defaultTimeSignature?.numerator ??
                4
              const tempo = await detectTempoFromAudioBufferAsync(buffer, {
                beatsPerBar,
              })
              if (!isCurrentGeneration(gen, saveGenerationRef.current)) return
              if (tempo) {
                const patch: Partial<SongSettings> = {}
                if (next.bpmSource !== 'manual') {
                  patch.bpm = tempo.bpm
                  patch.bpmSource = 'auto'
                }
                if (next.firstBeatSource !== 'manual') {
                  patch.firstBeatMs = tempo.firstBeatMs
                  patch.firstBeatSource = 'auto'
                  patch.beatOffsetMs = tempo.firstBeatMs
                }
                next = { ...next, ...patch }
              }
            }
          }
        }

        if (!isCurrentGeneration(gen, saveGenerationRef.current)) return

        await saveSong(next)

        setSongs((prev) => {
          const others = prev.filter((s) => s.id !== next.id)
          return [...others, next]
        })

        if (activeSetlist) {
          const songIds = activeSetlist.songIds.includes(next.id)
            ? activeSetlist.songIds
            : [...activeSetlist.songIds, next.id]
          const updated = { ...activeSetlist, songIds }
          await saveSetlist(updated)
          setSetlists((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
        }

        setEditingSong(null)
      } finally {
        if (isCurrentGeneration(gen, saveGenerationRef.current)) {
          setBusy(null)
        }
      }
    },
    [activeSetlist, global],
  )

  const clearPad = useCallback(
    async (songId: string) => {
      await deleteSong(songId)
      setSongs((prev) => prev.filter((s) => s.id !== songId))
      if (activeSetlist) {
        const updated = {
          ...activeSetlist,
          songIds: activeSetlist.songIds.filter((id) => id !== songId),
        }
        await saveSetlist(updated)
        setSetlists((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
      }
      setEditingSong(null)
    },
    [activeSetlist],
  )

  const startSong = useCallback(async (song: SongSettings) => {
    if (!song.audioBlobId || song.audioMissing) return
    try {
      await audioEngine.ensureRunning()
      const blob = await loadAudioBlob(song.audioBlobId)
      if (!blob) throw new Error('Файл не найден')
      const buffer = await audioEngine.getBuffer(
        song.audioBlobId,
        await blob.arrayBuffer(),
      )
      setHighlightPad(song.padIndex)
      await audioEngine.playSong(song, buffer, global ?? DEFAULT_GLOBAL)
    } catch (e) {
      console.error(e)
      setBusy(`Ошибка: ${e instanceof Error ? e.message : 'воспроизведение'}`)
      setTimeout(() => setBusy(null), 2500)
    }
  }, [global])

  const triggerPad = useCallback(
    async (padIndex: number) => {
      const song = songsByPad.get(padIndex)
      if (!song?.audioBlobId || song.audioMissing) {
        openEditor(padIndex)
        return
      }

      const playing = engineStatus.state === 'playing'
      if (playing && global?.confirmPadSwitch) {
        if (engineStatus.songId !== song.id) {
          setPendingConfirm({ songId: song.id, padIndex })
          return
        }
      }

      if (playing) audioEngine.stop()
      await startSong(song)
    },
    [songsByPad, engineStatus, global, openEditor, startSong],
  )

  const confirmSwitch = useCallback(async () => {
    if (!pendingConfirm) return
    const song = songs.find((s) => s.id === pendingConfirm.songId)
    setPendingConfirm(null)
    if (!song) return
    audioEngine.stop()
    await startSong(song)
  }, [pendingConfirm, songs, startSong])

  const cancelSwitch = useCallback(() => setPendingConfirm(null), [])

  const stop = useCallback(() => {
    audioEngine.stop()
  }, [])

  const patchSongs = useCallback((updated: SongSettings[]) => {
    if (updated.length === 0) return
    const map = new Map(updated.map((s) => [s.id, s]))
    setSongs((prev) => prev.map((s) => map.get(s.id) ?? s))
  }, [])

  if (!global) {
    return <div className="boot">Загрузка…</div>
  }

  const value: AppState & AppActions = {
    ready,
    songs,
    setlists,
    activeSetlistId,
    global,
    engineStatus,
    highlightPad,
    pendingConfirm,
    editingSong,
    busyMessage,
    setGlobal,
    selectSetlist,
    addSetlist,
    renameSetlist,
    removeSetlist,
    reorderSetlists,
    setPadCount,
    openEditor,
    closeEditor,
    saveEditedSong,
    clearPad,
    triggerPad,
    confirmSwitch,
    cancelSwitch,
    stop,
    reload,
    setBusy,
    patchSongs,
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp(): AppState & AppActions {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}
