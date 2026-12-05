import { useQuery } from '@tanstack/react-query'
import { api, type Me } from './api.ts'

/** The logged-in user (a 401 sends the page to /login). */
export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me'), staleTime: 60000, retry: false })
}
