import type { Role } from './api.ts'

export type { Role }

/** Which roles may open which page. The server enforces this; the app only hides and redirects. */
export const PAGES: Record<string, Role[]> = {
  '/': ['owner', 'uploader'],
  '/jobs': ['owner', 'admin', 'uploader'], // admin: read-only list
  '/jobs/:id': ['owner', 'uploader'],
  '/jobs/:id/timeline': ['owner', 'uploader'],
  '/new': ['owner', 'uploader'],
  '/files': ['owner', 'uploader'],
  '/products': ['owner', 'admin', 'uploader'],
  '/templates': ['owner'],
  '/settings': ['owner'],
  '/members': ['owner'],
  '/accounts': ['owner'],
  '/research': ['owner'],
  '/upload': ['owner', 'uploader'],
  '/account': ['owner', 'admin', 'uploader', 'talent'], // name, Log out; the extension key is owner/admin only
  '/takes': ['owner', 'talent'],
}

function matches(pattern: string, path: string): boolean {
  const a = pattern.split('/')
  const b = path.split('/')
  return a.length === b.length && a.every((seg, i) => (seg.startsWith(':') ? b[i] !== '' : seg === b[i]))
}

/** The owner may open anything (including pages that don't exist yet); other roles only listed pages. */
export function canOpen(role: Role, path: string): boolean {
  if (role === 'owner') return true
  let p = path.split(/[?#]/)[0]
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return Object.entries(PAGES).some(([pattern, roles]) => roles.includes(role) && matches(pattern, p))
}

export function homeFor(role: Role): string {
  return role === 'talent' ? '/takes' : role === 'admin' ? '/products' : '/'
}

/** Who may change products and their links (uploaders only look). The server enforces it. */
export function canEditProducts(role: Role | undefined): boolean {
  return role === 'owner' || role === 'admin'
}
