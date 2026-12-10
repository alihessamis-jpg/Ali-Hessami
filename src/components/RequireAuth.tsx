import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { NephronLoader } from './NephronLoader'

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth()

  if (loading) return <NephronLoader />
  if (!session) return <Navigate to="/login" replace />
  return <>{children}</>
}
