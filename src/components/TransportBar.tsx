// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useApp } from '../store/AppContext'

export function TransportBar() {
  const { engineStatus, songs } = useApp()

  const playing = engineStatus.state === 'playing'
  const song = playing ? songs.find((s) => s.id === engineStatus.songId) : null

  return (
    <header className="transport">
      <div className="transport__info">
        <div className="brand">Playback-player</div>
        <div className="transport__status">
          {playing && song ? `▶ ${song.name}` : 'Ожидание'}
        </div>
      </div>
    </header>
  )
}
