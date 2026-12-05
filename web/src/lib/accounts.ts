import { useQuery } from '@tanstack/react-query'
import { api, type Account } from './api.ts'

export function useAccounts() {
  return useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/api/accounts') })
}
