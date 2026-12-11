import { getDb } from '../storage/db'

/** Dedicated meta key — never included in export/import bundles. */
const TOKEN_META_KEY = 'githubUpdateToken'

export async function getGithubUpdateToken(): Promise<string> {
  try {
    const db = await getDb()
    const value = await db.get('meta', TOKEN_META_KEY)
    return typeof value === 'string' ? value.trim() : ''
  } catch {
    return ''
  }
}

export async function setGithubUpdateToken(token: string): Promise<void> {
  const db = await getDb()
  const trimmed = token.trim()
  if (!trimmed) {
    await db.delete('meta', TOKEN_META_KEY)
    return
  }
  await db.put('meta', trimmed, TOKEN_META_KEY)
}

export async function clearGithubUpdateToken(): Promise<void> {
  await setGithubUpdateToken('')
}
