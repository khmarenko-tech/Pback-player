// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useApp } from '../store/AppContext'

export function TransportBar() {
  const { stop, engineStatus, songs } = useApp()

  const playing = engineStatus.state === 'playing'
  const song = playing ? songs.find((s) => s.id === engineStatus.songId) : null

  return (
    <div className="transport">
      <div className="transport__info">
        <div className="brand">Playback-player</div>
        <div className="transport__status">
          {playing && song ? `▶ ${song.name}` : 'Ожидание'}
        </div>
      </div>
      <button
        type="button"
        className="btn btn--stop"
        onClick={stop}
        disabled={!playing}
      >
        СТОП
      </button>
    </div>
  )
}
