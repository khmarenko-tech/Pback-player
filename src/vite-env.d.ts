// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_DISTRIBUTION?: 'github' | 'rustore' | string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
