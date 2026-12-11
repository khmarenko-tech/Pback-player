// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { useApp } from '../store/AppContext'

export function SetlistTabs() {
  const { setlists, activeSetlistId, selectSetlist } = useApp()

  return (
    <div className="setlist-tabs" role="tablist">
      {setlists.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={s.id === activeSetlistId}
          className={s.id === activeSetlistId ? 'tab tab--active' : 'tab'}
          onClick={() => void selectSetlist(s.id)}
        >
          {s.name}
        </button>
      ))}
    </div>
  )
}
