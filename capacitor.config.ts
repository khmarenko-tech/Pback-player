// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'ru.khmarenko.playbackplayer',
  appName: 'Playback-player',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#0B1220',
  },
  server: {
    androidScheme: 'https',
  },
}

export default config
