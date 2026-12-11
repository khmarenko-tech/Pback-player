// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import {
  APP_VERSION,
  MAX_APK_BYTES,
  UPDATE_REPO,
  expectedApkName,
  expectedApkUrl,
  githubApiHeaders,
  latestReleaseApiUrl,
  latestReleasesPageUrl,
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

type GithubHttpResult = {
  status: number
  headers: Record<string, string>
  body: string
}

function normalizeHeaders(
  headers: Headers | Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key.toLowerCase()] = value
    })
    return out
  }
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = String(value)
  }
  return out
}

/**
 * Human-readable Russian explanation of a GitHub HTTP failure.
 * Exported for unit tests.
 */
export function formatGithubHttpError(
  status: number,
  headers: Record<string, string>,
  body: string,
): string {
  const remaining = headers['x-ratelimit-remaining']
  const reset = headers['x-ratelimit-reset']

  if (status === 404) {
    return 'Репозиторий закрыт или выпуск не найден'
  }

  if (
    (status === 403 || status === 429) &&
    (remaining === '0' || remaining === '0.0')
  ) {
    let msg =
      'GitHub временно ограничил запросы, попробуй позже или без VPN'
    const resetSec = Number(reset)
    if (Number.isFinite(resetSec) && resetSec > 0) {
      const when = new Date(resetSec * 1000)
      const time = when.toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      })
      msg += ` (сброс ~${time})`
    }
    return msg
  }

  let githubMessage = ''
  try {
    const parsed = JSON.parse(body) as { message?: string }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      githubMessage = parsed.message.trim()
    }
  } catch {
    /* ignore */
  }

  if (status === 403) {
    return githubMessage
      ? `GitHub 403: ${githubMessage}`
      : 'GitHub ответил 403 (доступ запрещён)'
  }

  return githubMessage
    ? `GitHub ${status}: ${githubMessage}`
    : `GitHub ответил кодом ${status}`
}

async function requestLatestRelease(): Promise<GithubHttpResult> {
  const headers = githubApiHeaders()
  // CapacitorHttp uses the native stack so User-Agent is not stripped (unlike WebView fetch).
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      method: 'GET',
      url: latestReleaseApiUrl(),
      headers,
      responseType: 'text',
    })
    const body =
      typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
    return {
      status: res.status,
      headers: normalizeHeaders(res.headers),
      body,
    }
  }

  const res = await fetch(latestReleaseApiUrl(), {
    method: 'GET',
    headers,
  })
  return {
    status: res.status,
    headers: normalizeHeaders(res.headers),
    body: await res.text(),
  }
}

/** Silent check — never throws. */
export async function fetchUpdateOffer(
  currentVersion: string = APP_VERSION,
): Promise<UpdateOffer | null> {
  try {
    const res = await requestLatestRelease()
    if (res.status < 200 || res.status >= 300) return null
    return parseLatestRelease(res.body, currentVersion)
  } catch {
    return null
  }
}

/** Manual check: throws so Settings can show a quiet status line. */
export async function fetchUpdateOfferStrict(
  currentVersion: string = APP_VERSION,
): Promise<UpdateOffer | null> {
  const res = await requestLatestRelease()
  if (res.status < 200 || res.status >= 300) {
    throw new Error(formatGithubHttpError(res.status, res.headers, res.body))
  }
  return parseLatestRelease(res.body, currentVersion)
}

export function releasePageUrl(version: string): string {
  return `https://github.com/${UPDATE_REPO.owner}/${UPDATE_REPO.name}/releases/tag/v${version}`
}

export { latestReleasesPageUrl }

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
