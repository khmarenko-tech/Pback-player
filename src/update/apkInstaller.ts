import { Capacitor, registerPlugin } from '@capacitor/core'
import { getGithubUpdateToken } from './tokenStore'
import { assetApiUrl, openPublicDownload, type UpdateOffer } from './updates'

type ApkInstallerPlugin = {
  downloadAndInstall(options: {
    assetApiUrl: string
    fileName: string
    token?: string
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
 * Download+install via native plugin when possible.
 * With a token: GitHub assets API (private releases).
 * Without a token: still try the assets API (public repo), then fall back to the browser URL.
 */
export async function downloadAndInstallUpdate(
  offer: UpdateOffer,
  onProgress?: (p: InstallProgress) => void,
): Promise<void> {
  const token = await getGithubUpdateToken()
  const native = Capacitor.isNativePlatform()

  if (!native) {
    onProgress?.({
      phase: 'error',
      message: 'Установка APK доступна только в Android-приложении.',
    })
    if (!token) openPublicDownload(offer.url)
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
      assetApiUrl: assetApiUrl(offer.assetId),
      fileName: `pback-player-${offer.version}.apk`,
      ...(token ? { token } : {}),
    })
    onProgress?.({ phase: 'done', message: 'Запущен установщик.' })
  } catch (e) {
    if (!token) {
      // Public-repo fallback: browser download URL
      onProgress?.({
        phase: 'done',
        message: 'Открываю ссылку на скачивание…',
      })
      openPublicDownload(offer.url)
      return
    }
    const msg = e instanceof Error ? e.message : 'Не удалось скачать или установить'
    onProgress?.({ phase: 'error', message: msg })
    throw e
  }
}
