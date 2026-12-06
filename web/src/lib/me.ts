import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Me } from './api.ts'
import { getLang, isLang, setLang, type Lang } from './i18n.ts'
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

/** Saves the user's language on their record (it then follows them to every device). */
export function useSaveLanguage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (language: Lang) => api.put<Me>('/api/me/language', { language }),
    onSuccess: (me) => qc.setQueryData(['me'], me),
  })
}

/** For the app shell: the language saved on the user record wins over this browser's. With
 *  nothing saved yet, the browser's pick (or its default) stays. */
export function useLanguageFromMe(me: Me | undefined): void {
  const lang = me?.language
  useEffect(() => {
    if (isLang(lang) && lang !== getLang()) setLang(lang)
  }, [lang])
}
