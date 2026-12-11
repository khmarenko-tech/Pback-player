// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'ru.gigplayer.backing',
  appName: 'Playback-player',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#0b0c0e',
  },
  server: {
    androidScheme: 'https',
  },
}

export default config
