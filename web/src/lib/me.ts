import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { api, type Me } from './api.ts'
import { canEditProducts } from './roles.ts'

/** The logged-in user (a 401 sends the page to /login). */
export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me'), staleTime: 60000, retry: false })
}

/** Ends the session, forgets everything cached and goes to the login page. */
export function useLogout() {
  const qc = useQueryClient()
  const nav = useNavigate()
  return async () => {
    try {
      await api.post('/api/logout')
    } catch {
      /* already logged out */
    }
    qc.clear()
    nav('/login', { replace: true })
  }
}

/** True when the logged-in user may edit products and links (owner, admin). */
export function useCanEditProducts(): boolean {
  return canEditProducts(useMe().data?.role)
}
