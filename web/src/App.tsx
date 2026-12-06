import { Clapperboard, FolderOpen, IdCard, Film, LayoutDashboard, LogOut, Package, Palette, PanelLeftClose, PanelLeftOpen, Plus, Settings as SettingsIcon, UploadCloud, User, Users } from 'lucide-react'
import { useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Logo } from '@/components/common'
import { Button } from '@/components/ui/button'
import { ApiError, type Me } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useLanguageFromMe, useLogout, useMe } from '@/lib/me'
import { useNewTakeAlerts } from '@/lib/newTakes'
import { canOpen, homeFor } from '@/lib/roles'
import { useTaskAlerts } from '@/lib/taskAlerts'
import { cn } from '@/lib/utils'
import Account from '@/pages/Account'
import Accounts from '@/pages/Accounts'
import Dashboard from '@/pages/Dashboard'
import Files from '@/pages/Files'
import JobDetail from '@/pages/JobDetail'
import Jobs from '@/pages/Jobs'
import Login from '@/pages/Login'
import Members from '@/pages/Members'
import MyTakes from '@/pages/MyTakes'
import NewJob from '@/pages/NewJob'
import Products from '@/pages/Products'
import Settings from '@/pages/Settings'
import Upload from '@/pages/Upload'
import Templates from '@/pages/Templates'
import TimelineEdit from '@/pages/TimelineEdit'

type NavKey = 'dashboard' | 'jobs' | 'upload' | 'files' | 'products' | 'templates' | 'settings' | 'members' | 'accounts' | 'myTakes'
const NAV: { to: string; k: NavKey; short?: 'home'; icon: typeof Film; end?: boolean; only?: string }[] = [
  { to: '/', k: 'dashboard', short: 'home', icon: LayoutDashboard, end: true },
  { to: '/jobs', k: 'jobs', icon: Clapperboard },
  { to: '/upload', k: 'upload', icon: UploadCloud },
  { to: '/files', k: 'files', icon: FolderOpen },
  { to: '/products', k: 'products', icon: Package },
  { to: '/templates', k: 'templates', icon: Palette },
  { to: '/settings', k: 'settings', icon: SettingsIcon },
  { to: '/members', k: 'members', icon: Users },
  { to: '/accounts', k: 'accounts', icon: IdCard },
  { to: '/takes', k: 'myTakes', icon: Film, only: 'talent' },
]

export default function App() {
  const path = useLocation().pathname
  const me = useMe()
  const t = useT()
  useLanguageFromMe(me.data)
  if (path === '/login') return <Login />
  if (!me.data) {
    if (!me.isError) return null // loading
    if (me.error instanceof ApiError && me.error.status === 401) return null // on its way to /login
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-4 text-center">
        <p className="text-sm text-muted-foreground">{t.common.cantReachServer}</p>
        <Button onClick={() => me.refetch()} disabled={me.isFetching}>
          {t.common.tryAgain}
        </Button>
      </div>
    )
  }
  return <Shell me={me.data} />
}

function Shell({ me }: { me: Me }) {
  const nav = useNavigate()
  const logout = useLogout()
  const t = useT().shell.nav
  const loc = useLocation()
  const path = loc.pathname
  const role = me.role
  const feed = role === 'owner' || role === 'uploader' // the event feed answers 403 to other roles
  useTaskAlerts((link) => nav(link), feed)
  const fresh = useNewTakeAlerts(path === '/new' || path === '/files', () => nav('/'), feed)
  const items = NAV.filter((n) => (n.only ? n.only === role : canOpen(role, n.to))).map((n) => ({ ...n, label: t[n.k], short: n.short && t[n.short] }))
  const tabs = items.filter((n) => n.to !== '/members' && n.to !== '/accounts') // Members and Accounts stay desktop pages
  const canNew = role === 'owner' || role === 'uploader'
  const badge = (to: string) => (to === '/' && fresh > 0 && path !== '/' ? fresh : 0)
  const [collapsed, setCollapsedState] = useState(() => localStorage.getItem('sidebar.collapsed') === '1')
  const setCollapsed = (v: boolean) => {
    localStorage.setItem('sidebar.collapsed', v ? '1' : '0')
    setCollapsedState(v)
  }
  if (!canOpen(role, path)) return <Navigate to={homeFor(role)} replace />
  return (
    <div className="min-h-dvh md:flex">
      {/* desktop sidebar */}
      <aside className={cn('hidden md:flex shrink-0 flex-col gap-1 border-r sticky top-0 h-dvh transition-[width]', collapsed ? 'w-16 p-2.5' : 'w-56 p-4')}>
        <div className={cn('flex items-center gap-2 pb-4', collapsed ? 'justify-center pt-1.5' : 'px-2')}>
          <Logo />
          {!collapsed && <span className="font-semibold tracking-tight">AutoEdit</span>}
        </div>
        {canNew && (
          <Button className="mb-3" size={collapsed ? 'icon' : 'default'} onClick={() => nav('/new')} title={collapsed ? t.newEdit : undefined} aria-label={t.newEdit}>
            <Plus /> {!collapsed && t.newEdit}
          </Button>
        )}
        {items.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            title={collapsed ? n.label : undefined}
            className={({ isActive }) =>
              cn(
                'relative flex items-center gap-3 rounded-md py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground',
                collapsed ? 'justify-center px-0' : 'px-3',
                isActive && 'bg-accent text-foreground font-medium',
              )
            }
          >
            <n.icon className="size-4" /> {!collapsed && n.label}
            {badge(n.to) > 0 && (
              <span
                className={cn('rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground', collapsed ? 'absolute right-0.5 top-0.5 px-1 text-[10px] leading-4' : 'ml-auto')}
                title={t.newTakesBadge}
              >
                {badge(n.to)}
              </span>
            )}
          </NavLink>
        ))}
        <div className={cn('mt-auto grid gap-1 border-t pt-2', collapsed && 'justify-items-center')}>
          {role === 'owner' || role === 'admin' ? (
            <NavLink to="/account" title={t.yourAccount} className={cn('truncate rounded-md py-1.5 text-sm text-muted-foreground hover:text-foreground', collapsed ? 'px-0 text-xs' : 'px-3')}>
              {collapsed ? (me.display_name || me.username).slice(0, 2) : me.display_name || me.username}
            </NavLink>
          ) : (
            !collapsed && <span className="truncate px-3 py-1.5 text-sm text-muted-foreground">{me.display_name || me.username}</span>
          )}
          <button
            onClick={logout}
            className={cn('flex items-center gap-3 rounded-md py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground', collapsed ? 'justify-center px-2' : 'px-3')}
            title={t.logOut}
            aria-label={t.logOut}
          >
            <LogOut className="size-4" /> {!collapsed && t.logOut}
          </button>
        </div>
        <button
          onClick={() => setCollapsed(!collapsed)}
          className={cn('flex items-center gap-3 rounded-md py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground', collapsed ? 'justify-center' : 'px-3')}
          title={collapsed ? t.expand : t.collapse}
          aria-label={collapsed ? t.expand : t.collapse}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> {t.collapseShort}</>}
        </button>
      </aside>

      <main className={cn('@container/main flex-1 min-w-0 pb-24', /^\/jobs\/[^/]+\/timeline$/.test(path) ? 'md:pb-0' : 'md:pb-8')}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/activity" element={<Navigate to="/" replace />} />
          <Route path="/files" element={<Files />} />
          <Route path="/new" element={<NewJob />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
          <Route path="/jobs/:id/timeline" element={<TimelineEdit />} />
          <Route path="/products" element={<Products />} />
          <Route path="/templates" element={<Templates />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/members" element={<Members />} />
          <Route path="/accounts" element={<Accounts />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/takes" element={<MyTakes />} />
          <Route path="/account" element={<Account />} />
        </Routes>
      </main>

      {/* mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t bg-background/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length + (canNew ? 1 : 0) + 1}, minmax(0, 1fr))` }}>
          {tabs.slice(0, 3).map((n) => <MobileTab key={n.to} {...n} badge={badge(n.to)} />)}
          {canNew && (
            <button onClick={() => nav('/new')} className="flex items-center justify-center" aria-label={t.newEdit}>
              <span className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg">
                <Plus className="size-6" />
              </span>
            </button>
          )}
          {tabs.slice(3).map((n) => <MobileTab key={n.to} {...n} badge={badge(n.to)} />)}
          <MobileTab to="/account" label={me.display_name || me.username} icon={User} badge={0} />
        </div>
      </nav>
    </div>
  )
}

function MobileTab({ to, label, short, icon: Icon, end, badge }: { to: string; label: string; short?: string; icon: typeof Film; end?: boolean; badge: number }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn('flex min-w-0 flex-col items-center gap-0.5 px-0.5 py-2 text-[10px] text-muted-foreground', isActive && 'text-primary')
      }
    >
      <span className="relative">
        <Icon className="size-5" />
        {badge > 0 && (
          <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">{badge}</span>
        )}
      </span>
      <span className="max-w-full truncate">{short || label}</span>
    </NavLink>
  )
}
