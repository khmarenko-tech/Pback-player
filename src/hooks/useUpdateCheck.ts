// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useCallback, useEffect, useRef, useState } from 'react'
import { UPDATES_ENABLED } from '../distribution'
import { APP_VERSION, UPDATE_CHECK_INTERVAL_MS } from '../update/config'
import { downloadAndInstallUpdate, type InstallProgress } from '../update/apkInstaller'
import { wipeLegacyGithubUpdateToken } from '../update/legacyCleanup'
import {
  fetchUpdateOffer,
  fetchUpdateOfferStrict,
  latestReleasesPageUrl,
  openInBrowser,
  type UpdateOffer,
} from '../update/updates'

export type UpdateCheckState = {
  offer: UpdateOffer | null
  checking: boolean
  installing: boolean
  info: string | null
  /** True when the last manual/auto check failed with an HTTP/network error. */
  checkFailed: boolean
  check: (force?: boolean) => void
  later: () => void
  download: () => void
  openReleasesPage: () => void
  currentVersion: string
}

export function useUpdateCheck(): UpdateCheckState {
  const [offer, setOffer] = useState<UpdateOffer | null>(null)
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const dismissed = useRef(false)
  const lastCheck = useRef(0)
  const inFlight = useRef(false)

  useEffect(() => {
    if (!UPDATES_ENABLED) {
      setReady(true)
      return
    }
    void (async () => {
      await wipeLegacyGithubUpdateToken()
      setReady(true)
    })()
  }, [])

  const check = useCallback((force = false) => {
    if (!UPDATES_ENABLED) return
    if (inFlight.current) return
    if (offer != null && !force) return
    if (dismissed.current && !force) return
    const now = Date.now()
    if (!force && lastCheck.current !== 0 && now - lastCheck.current < UPDATE_CHECK_INTERVAL_MS) {
      return
    }
    lastCheck.current = now

    void (async () => {
      inFlight.current = true
      setChecking(true)
      if (force) {
        setInfo(null)
        setCheckFailed(false)
      }
      try {
        if (force) {
          try {
            const found = await fetchUpdateOfferStrict(APP_VERSION)
            if (found) {
              dismissed.current = false
              setOffer(found)
              setInfo(null)
              setCheckFailed(false)
            } else {
              setInfo(`Уже стоит последняя версия ${APP_VERSION}`)
              setCheckFailed(false)
            }
          } catch (e) {
            setInfo(e instanceof Error ? e.message : 'Не удалось проверить обновление.')
            setCheckFailed(true)
          }
        } else {
          const found = await fetchUpdateOffer(APP_VERSION)
          if (found) {
            dismissed.current = false
            setOffer(found)
            setCheckFailed(false)
          }
        }
      } finally {
        inFlight.current = false
        setChecking(false)
      }
    })()
  }, [offer])

  const later = useCallback(() => {
    dismissed.current = true
    setOffer(null)
  }, [])

  const download = useCallback(() => {
    if (!UPDATES_ENABLED || !offer || installing) return
    void (async () => {
      setInstalling(true)
      setInfo(null)
      try {
        await downloadAndInstallUpdate(offer, (p: InstallProgress) => {
          if (p.phase === 'error' || p.phase === 'need_permission') {
            setInfo(p.message)
            setCheckFailed(true)
          }
        })
      } catch (e) {
        setInfo(e instanceof Error ? e.message : 'Ошибка установки')
        setCheckFailed(true)
      } finally {
        setInstalling(false)
      }
    })()
  }, [offer, installing])

  const openReleasesPage = useCallback(() => {
    if (!UPDATES_ENABLED) return
    openInBrowser(latestReleasesPageUrl())
  }, [])

  useEffect(() => {
    if (!UPDATES_ENABLED || !ready) return
    check(false)
    const onVis = () => {
      if (document.visibilityState === 'visible') check(false)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [check, ready])

  return {
    offer,
    checking,
    installing,
    info,
    checkFailed,
    check,
    later,
    download,
    openReleasesPage,
    currentVersion: APP_VERSION,
  }
}
