// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useCallback, useEffect, useRef, useState } from 'react'
import { APP_VERSION, UPDATE_CHECK_INTERVAL_MS } from '../update/config'
import { downloadAndInstallUpdate, type InstallProgress } from '../update/apkInstaller'
import { wipeLegacyGithubUpdateToken } from '../update/legacyCleanup'
import { fetchUpdateOffer, fetchUpdateOfferStrict, type UpdateOffer } from '../update/updates'

export type UpdateCheckState = {
  offer: UpdateOffer | null
  checking: boolean
  installing: boolean
  info: string | null
  check: (force?: boolean) => void
  later: () => void
  download: () => void
  currentVersion: string
}

export function useUpdateCheck(): UpdateCheckState {
  const [offer, setOffer] = useState<UpdateOffer | null>(null)
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const dismissed = useRef(false)
  const lastCheck = useRef(0)
  const inFlight = useRef(false)

  useEffect(() => {
    void (async () => {
      await wipeLegacyGithubUpdateToken()
      setReady(true)
    })()
  }, [])

  const check = useCallback((force = false) => {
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
      if (force) setInfo(null)
      try {
        if (force) {
          try {
            const found = await fetchUpdateOfferStrict(APP_VERSION)
            if (found) {
              dismissed.current = false
              setOffer(found)
              setInfo(null)
            } else {
              setInfo(`Уже стоит последняя версия ${APP_VERSION}`)
            }
          } catch (e) {
            setInfo(e instanceof Error ? e.message : 'Не удалось проверить обновление.')
          }
        } else {
          const found = await fetchUpdateOffer(APP_VERSION)
          if (found) {
            dismissed.current = false
            setOffer(found)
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
    if (!offer || installing) return
    void (async () => {
      setInstalling(true)
      setInfo(null)
      try {
        await downloadAndInstallUpdate(offer, (p: InstallProgress) => {
          if (p.phase === 'error' || p.phase === 'need_permission') {
            setInfo(p.message)
          }
        })
      } catch (e) {
        setInfo(e instanceof Error ? e.message : 'Ошибка установки')
      } finally {
        setInstalling(false)
      }
    })()
  }, [offer, installing])

  useEffect(() => {
    if (!ready) return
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
    check,
    later,
    download,
    currentVersion: APP_VERSION,
  }
}
