// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { expectedApkName, githubUserAgent } from './config'
import { latestReleasesPageUrl, openInBrowser, releasePageUrl, type UpdateOffer } from './updates'

type ApkInstallerPlugin = {
  downloadAndInstall(options: {
    downloadUrl: string
    fileName: string
    userAgent: string
  }): Promise<{ ok: boolean }>
  canInstallPackages(): Promise<{ allowed: boolean }>
  openInstallPermissionSettings(): Promise<void>
}

const ApkInstaller = registerPlugin<ApkInstallerPlugin>('ApkInstaller')

export type InstallProgress = {
  phase: 'idle' | 'downloading' | 'installing' | 'need_permission' | 'done' | 'error'
  message: string
}

/**
 * Download the public release asset and open the system package installer.
 * On failure, open the release page in the browser.
 */
export async function downloadAndInstallUpdate(
  offer: UpdateOffer,
  onProgress?: (p: InstallProgress) => void,
): Promise<void> {
  const native = Capacitor.isNativePlatform()
  const fallback = () => {
    onProgress?.({
      phase: 'done',
      message: 'Открываю страницу релиза…',
    })
    openInBrowser(releasePageUrl(offer.version))
  }

  if (!native) {
    onProgress?.({
      phase: 'error',
      message: 'Установка APK доступна только в Android-приложении.',
    })
    openInBrowser(latestReleasesPageUrl())
    return
  }

  try {
    const perm = await ApkInstaller.canInstallPackages()
    if (!perm.allowed) {
      onProgress?.({
        phase: 'need_permission',
        message:
          'Разрешите установку из этого приложения (Неизвестные источники), затем нажмите «Скачать» снова.',
      })
      await ApkInstaller.openInstallPermissionSettings()
      return
    }

    onProgress?.({ phase: 'downloading', message: 'Скачиваю обновление…' })
    await ApkInstaller.downloadAndInstall({
      downloadUrl: offer.url,
      fileName: expectedApkName(offer.version),
      userAgent: githubUserAgent(),
    })
    onProgress?.({ phase: 'done', message: 'Запущен установщик.' })
  } catch {
    fallback()
  }
}
