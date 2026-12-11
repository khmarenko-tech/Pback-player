// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import {
  APP_VERSION,
  MAX_APK_BYTES,
  UPDATE_REPO,
  expectedApkName,
  expectedApkUrl,
  latestReleaseApiUrl,
} from './config'

export type UpdateOffer = {
  version: string
  /** Public browser download URL (exact GitHub Releases form). */
  url: string
  size: number
  notes: string
}

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/

export function isNewerVersion(remote: string, local: string): boolean {
  const remoteParts = versionParts(remote)
  const localParts = versionParts(local)
  if (remoteParts.length === 0) return false
  const count = Math.max(remoteParts.length, localParts.length)
  for (let i = 0; i < count; i++) {
    const difference = (remoteParts[i] ?? 0) - (localParts[i] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return false
}

export function parseLatestRelease(
  json: string,
  currentVersion: string,
): UpdateOffer | null {
  let root: {
    tag_name?: string
    body?: string | null
    assets?: Array<{
      name?: string
      browser_download_url?: string
      size?: number
    }>
  }
  try {
    root = JSON.parse(json) as typeof root
  } catch {
    return null
  }

  const version = String(root.tag_name ?? '').replace(/^v/, '')
  if (!VERSION_PATTERN.test(version) || !isNewerVersion(version, currentVersion)) {
    return null
  }

  const assets = root.assets
  if (!Array.isArray(assets)) return null

  const expectedName = expectedApkName(version)
  const expectedUrl = expectedApkUrl(version)

  for (const asset of assets) {
    if (!asset || asset.name !== expectedName) continue
    if (asset.browser_download_url !== expectedUrl) return null
    const size = Number(asset.size) || 0
    if (size <= 0 || size > MAX_APK_BYTES) return null
    const notes = typeof root.body === 'string' ? root.body.trim() : ''
    return { version, url: expectedUrl, size, notes }
  }
  return null
}

async function requestLatestReleaseJson(): Promise<Response> {
  return fetch(latestReleaseApiUrl(), {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Playback-player',
    },
  })
}

/** Silent check — never throws. */
export async function fetchUpdateOffer(
  currentVersion: string = APP_VERSION,
): Promise<UpdateOffer | null> {
  try {
    const res = await requestLatestReleaseJson()
    if (!res.ok) return null
    return parseLatestRelease(await res.text(), currentVersion)
  } catch {
    return null
  }
}

/** Manual check: throws so Settings can show a quiet status line. */
export async function fetchUpdateOfferStrict(
  currentVersion: string = APP_VERSION,
): Promise<UpdateOffer | null> {
  const res = await requestLatestReleaseJson()
  if (res.status === 404) {
    throw new Error('Релиз не найден (404).')
  }
  if (!res.ok) throw new Error(`GitHub ответил кодом ${res.status}`)
  return parseLatestRelease(await res.text(), currentVersion)
}

export function releasePageUrl(version: string): string {
  return `https://github.com/${UPDATE_REPO.owner}/${UPDATE_REPO.name}/releases/tag/v${version}`
}

export function openInBrowser(url: string): void {
  try {
    const a = document.createElement('a')
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    document.body.appendChild(a)
    a.click()
    a.remove()
  } catch {
    try {
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      /* ignore */
    }
  }
}

function versionParts(value: string): number[] {
  const clean = value.replace(/^v/, '')
  if (!VERSION_PATTERN.test(clean)) return []
  return clean.split('.').map((p) => Number.parseInt(p, 10))
}
