import { describe, expect, it } from 'vitest'
import { expectedApkName, expectedApkUrl } from './config'
import { assetApiUrl, isNewerVersion, parseLatestRelease } from './updates'

describe('isNewerVersion', () => {
  it('compares semver parts', () => {
    expect(isNewerVersion('1.1.0', '1.0.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '1.1.0')).toBe(false)
    expect(isNewerVersion('1.1.0', '1.1.0')).toBe(false)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true)
  })

  it('rejects non-semver', () => {
    expect(isNewerVersion('latest', '1.0.0')).toBe(false)
  })
})

describe('parseLatestRelease', () => {
  it('accepts matching asset, URL and id', () => {
    const version = '1.2.0'
    const json = JSON.stringify({
      tag_name: `v${version}`,
      body: 'Исправления',
      assets: [
        {
          id: 424242,
          name: expectedApkName(version),
          browser_download_url: expectedApkUrl(version),
          size: 5_000_000,
        },
      ],
    })
    const offer = parseLatestRelease(json, '1.1.0')
    expect(offer).toEqual({
      version,
      url: expectedApkUrl(version),
      assetId: 424242,
      size: 5_000_000,
      notes: 'Исправления',
    })
  })

  it('rejects wrong download URL, name or missing id', () => {
    const version = '1.2.0'
    const badUrl = JSON.stringify({
      tag_name: `v${version}`,
      assets: [
        {
          id: 1,
          name: expectedApkName(version),
          browser_download_url: 'https://evil.example/a.apk',
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(badUrl, '1.1.0')).toBeNull()

    const badName = JSON.stringify({
      tag_name: `v${version}`,
      assets: [
        {
          id: 1,
          name: 'other.apk',
          browser_download_url: expectedApkUrl(version),
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(badName, '1.1.0')).toBeNull()

    const noId = JSON.stringify({
      tag_name: `v${version}`,
      assets: [
        {
          name: expectedApkName(version),
          browser_download_url: expectedApkUrl(version),
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(noId, '1.1.0')).toBeNull()
  })

  it('ignores same or older tags', () => {
    const json = JSON.stringify({
      tag_name: 'v1.1.0',
      assets: [
        {
          id: 9,
          name: expectedApkName('1.1.0'),
          browser_download_url: expectedApkUrl('1.1.0'),
          size: 1000,
        },
      ],
    })
    expect(parseLatestRelease(json, '1.1.0')).toBeNull()
  })
})

describe('assetApiUrl', () => {
  it('builds the private asset endpoint', () => {
    expect(assetApiUrl(123)).toBe(
      'https://api.github.com/repos/khmarenko-tech/Pback-player/releases/assets/123',
    )
  })
})
