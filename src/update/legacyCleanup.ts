// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { getDb } from '../storage/db'

/** Legacy meta key from 1.1.0 — wipe on upgrade; never store tokens again. */
const LEGACY_TOKEN_META_KEY = 'githubUpdateToken'

/** Best-effort delete of any previously saved GitHub PAT from IndexedDB. */
export async function wipeLegacyGithubUpdateToken(): Promise<void> {
  try {
    const db = await getDb()
    await db.delete('meta', LEGACY_TOKEN_META_KEY)
  } catch {
    /* ignore — silent */
  }
}
