// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
/** Single place for the GitHub repo used by update checks / download URLs. */
export const UPDATE_REPO = {
  owner: 'khmarenko-tech',
  name: 'Pback-player',
} as const

/** Must stay in sync with android/app/build.gradle versionName. */
export const APP_VERSION = '1.6.10'

export const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000
export const MAX_APK_BYTES = 80 * 1024 * 1024

export function githubUserAgent(): string {
  return `Playback-player/${APP_VERSION} (Android)`
}

export function githubApiHeaders(): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': githubUserAgent(),
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

export function latestReleaseApiUrl(): string {
  return `https://api.github.com/repos/${UPDATE_REPO.owner}/${UPDATE_REPO.name}/releases/latest`
}

export function latestReleasesPageUrl(): string {
  return `https://github.com/${UPDATE_REPO.owner}/${UPDATE_REPO.name}/releases/latest`
}

export function expectedApkName(version: string): string {
  return `playback-player-${version}.apk`
}

export function expectedApkUrl(version: string): string {
  return `https://github.com/${UPDATE_REPO.owner}/${UPDATE_REPO.name}/releases/download/v${version}/${expectedApkName(version)}`
}
