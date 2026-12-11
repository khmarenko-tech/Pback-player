// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { createContext, useContext, type ReactNode } from 'react'
import { useUpdateCheck, type UpdateCheckState } from '../hooks/useUpdateCheck'

const Ctx = createContext<UpdateCheckState | null>(null)

export function UpdateProvider({ children }: { children: ReactNode }) {
  const value = useUpdateCheck()
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useUpdate(): UpdateCheckState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useUpdate outside UpdateProvider')
  return v
}
