// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { expectedApkName, expectedApkUrl, githubApiHeaders, githubUserAgent } from './config'
import {
  formatGithubHttpError,
  isNewerVersion,
  parseLatestRelease,
  releasePageUrl,
} from './updates'

describe('isNewerVersion', () => {
  it('compares semver parts', () => {
    expect(isNewerVersion('1.2.0', '1.1.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '1.1.0')).toBe(false)
    expect(isNewerVersion('1.1.0', '1.1.0')).toBe(false)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true)
  })

  it('rejects non-semver', () => {
    expect(isNewerVersion('latest', '1.0.0')).toBe(false)
  })
})

describe('parseLatestRelease', () => {
  it('accepts matching asset and URL', () => {
    const version = '1.3.0'
    const json = JSON.stringify({
      tag_name: `v${version}`,
      body: 'Исправления',
      assets: [
        {
          name: expectedApkName(version),
          browser_download_url: expectedApkUrl(version),
          size: 5_000_000,
        },
      ],
    })
    const offer = parseLatestRelease(json, '1.2.0')
    expect(offer).toEqual({
      version,
      url: expectedApkUrl(version),
      size: 5_000_000,
      notes: 'Исправления',
    })
  })

  it('rejects wrong download URL or name', () => {
    const version = '1.3.0'
    const badUrl = JSON.stringify({
      tag_name: `v${version}`,
      assets: [
        {
          name: expectedApkName(version),
          browser_download_url: 'https://evil.example/a.apk',
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(badUrl, '1.2.0')).toBeNull()

    const badName = JSON.stringify({
      tag_name: `v${version}`,
      assets: [
        {
          name: 'other.apk',
          browser_download_url: expectedApkUrl(version),
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(badName, '1.2.0')).toBeNull()
  })

  it('ignores same or older tags', () => {
    const json = JSON.stringify({
      tag_name: 'v1.2.0',
      assets: [
        {
          name: expectedApkName('1.2.0'),
          browser_download_url: expectedApkUrl('1.2.0'),
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(json, '1.2.0')).toBeNull()
  })
})

describe('releasePageUrl', () => {
  it('points at the tag page', () => {
    expect(releasePageUrl('1.4.0')).toBe(
      'https://github.com/khmarenko-tech/Pback-player/releases/tag/v1.4.0',
    )
  })
})

describe('github headers', () => {
  it('includes versioned User-Agent and API version', () => {
    expect(githubUserAgent()).toMatch(/^Playback-player\/\d+\.\d+\.\d+ \(Android\)$/)
    const h = githubApiHeaders()
    expect(h.Accept).toBe('application/vnd.github+json')
    expect(h['X-GitHub-Api-Version']).toBe('2022-11-28')
    expect(h['User-Agent']).toBe(githubUserAgent())
  })
})

describe('formatGithubHttpError', () => {
  it('explains 404', () => {
    expect(formatGithubHttpError(404, {}, '')).toBe(
      'Репозиторий закрыт или выпуск не найден',
    )
  })

  it('explains rate-limit 403', () => {
    const msg = formatGithubHttpError(
      403,
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000000' },
      '',
    )
    expect(msg).toContain('временно ограничил запросы')
    expect(msg).toContain('VPN')
    expect(msg).toContain('сброс')
  })

  it('shows GitHub message on other 403', () => {
    expect(
      formatGithubHttpError(403, {}, JSON.stringify({ message: 'Nope' })),
    ).toBe('GitHub 403: Nope')
  })
})
