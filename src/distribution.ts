// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

/** Build-time distribution channel (`github` | `rustore`). */
export type Distribution = 'github' | 'rustore'

const raw = import.meta.env.VITE_DISTRIBUTION

export const DISTRIBUTION: Distribution = raw === 'rustore' ? 'rustore' : 'github'

/** GitHub flavor only: in-app update check / APK install. */
export const UPDATES_ENABLED = DISTRIBUTION === 'github'
