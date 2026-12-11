// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/oswald/500.css'
import '@fontsource/oswald/700.css'
import '@fontsource/manrope/400.css'
import '@fontsource/manrope/600.css'
import '@fontsource/manrope/700.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if ('serviceWorker' in navigator) {
  void import('virtual:pwa-register').then(({ registerSW }) => {
    registerSW({ immediate: true })
  }).catch(() => {
    /* PWA plugin absent in some test envs */
  })
}
