// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useEffect, useRef } from 'react'

/** Keep screen awake while the app is visible (stage use). */
export function useWakeLock(enabled = true): void {
  const sentinel = useRef<WakeLockSentinel | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false

    const requestWeb = async () => {
      try {
        if (!('wakeLock' in navigator)) return
        const lock = await navigator.wakeLock.request('screen')
        if (cancelled) {
          await lock.release()
          return
        }
        sentinel.current = lock
        lock.addEventListener('release', () => {
          sentinel.current = null
        })
      } catch {
        /* unsupported / denied */
      }
    }

    const requestNative = async () => {
      try {
        const mod = await import('@capacitor-community/keep-awake')
        await mod.KeepAwake.keepAwake()
      } catch {
        /* web / plugin missing */
      }
    }

    void requestWeb()
    void requestNative()

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void requestWeb()
        void requestNative()
      }
    }
    document.addEventListener('visibilitychange', onVis)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVis)
      void sentinel.current?.release()
      sentinel.current = null
      void import('@capacitor-community/keep-awake')
        .then((m) => m.KeepAwake.allowSleep())
        .catch(() => undefined)
    }
  }, [enabled])
}
