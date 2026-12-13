import { Clapperboard, Coins, FolderOpen, IdCard, Film, LayoutDashboard, LogOut, Package, Palette, PanelLeftClose, PanelLeftOpen, Plus, Settings as SettingsIcon, Telescope, UploadCloud, User, Users } from 'lucide-react'
import { useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AccountPicker } from '@/components/AccountPicker'
import { Logo } from '@/components/common'
import { SidebarCollapsed } from '@/lib/sidebar'
import { Button } from '@/components/ui/button'
import { ApiError, type Me } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useLanguageFromMe, useLogout, useMe } from '@/lib/me'
import { useNewTakeCount } from '@/lib/newTakes'
import { canOpen, homeFor } from '@/lib/roles'
import { useTaskAlerts } from '@/lib/taskAlerts'
import { cn } from '@/lib/utils'
import Account from '@/pages/Account'
import Accounts from '@/pages/Accounts'
import Commission from '@/pages/Commission'
import Dashboard from '@/pages/Dashboard'
import Files from '@/pages/Files'
import JobDetail from '@/pages/JobDetail'
import Jobs from '@/pages/Jobs'
import Login from '@/pages/Login'
import Members from '@/pages/Members'
import MyTakes from '@/pages/MyTakes'
import NewJob from '@/pages/NewJob'
import Products from '@/pages/Products'
import Research from '@/pages/Research'
import ProductDetail from '@/pages/ProductDetail'
import Settings from '@/pages/Settings'
import Upload from '@/pages/Upload'
import Templates from '@/pages/Templates'
import TimelineEdit from '@/pages/TimelineEdit'

type NavKey = 'dashboard' | 'jobs' | 'upload' | 'files' | 'products' | 'templates' | 'settings' | 'members' | 'accounts' | 'research' | 'commission' | 'myTakes'
const NAV: { to: string; k: NavKey; short?: 'home'; icon: typeof Film; end?: boolean; only?: string }[] = [
  { to: '/', k: 'dashboard', short: 'home', icon: LayoutDashboard, end: true },
  { to: '/jobs', k: 'jobs', icon: Clapperboard },
  { to: '/upload', k: 'upload', icon: UploadCloud },
  { to: '/files', k: 'files', icon: FolderOpen },
  { to: '/products', k: 'products', icon: Package },
  { to: '/research', k: 'research', icon: Telescope },
  { to: '/commission', k: 'commission', icon: Coins },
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
  const fresh = useNewTakeCount(feed)
  const items = NAV.filter((n) => (n.only ? n.only === role : canOpen(role, n.to))).map((n) => ({ ...n, label: t[n.k], short: n.short && t[n.short] }))
  const tabs = items.filter((n) => !['/members', '/accounts', '/research', '/commission'].includes(n.to)) // desktop sidebar only; phones reach Research from Products and Komisi from the Dashboard
  const canNew = role === 'owner' || role === 'uploader'
  const badge = (to: string) => (to === '/' && fresh > 0 && path !== '/' ? fresh : 0)
  const [collapsed, setCollapsedState] = useState(() => localStorage.getItem('sidebar.collapsed') === '1')
  const setCollapsed = (v: boolean) => {
    localStorage.setItem('sidebar.collapsed', v ? '1' : '0')
    setCollapsedState(v)
  }
  if (!canOpen(role, path)) return <Navigate to={homeFor(role)} replace />
  return (
    <SidebarCollapsed.Provider value={collapsed}>
    <div className="min-h-dvh md:flex">
      {/* desktop sidebar */}
      <aside className={cn('hidden md:flex shrink-0 flex-col gap-1 sticky top-0 h-dvh transition-[width] duration-300 ease-emphasized', collapsed ? 'w-24 items-center px-2 py-4' : 'w-64 px-3 py-4')}>
        <div className={cn('flex items-center gap-2 pb-5', collapsed ? 'justify-center pt-1.5' : 'px-4 pt-1')}>
          <Logo />
          {!collapsed && <span className="text-lg font-medium">AutoEdit</span>}
        </div>
        {!collapsed && <AccountPicker className="mb-3" />}
        {canNew && (
          <button
            type="button"
            className={cn('mb-4 flex h-14 shrink-0 items-center gap-3 rounded-[1rem] bg-brand font-medium text-brand-foreground shadow-m3 transition-[border-radius,box-shadow] duration-300 ease-spring hover:shadow-m2 active:rounded-[1.75rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring', collapsed ? 'w-14 justify-center' : 'w-fit pl-4 pr-5')}
            onClick={() => nav('/new')}
            title={collapsed ? t.newEdit : undefined}
            aria-label={t.newEdit}
          >
            <Plus className="size-6" /> {!collapsed && t.newEdit}
          </button>
        )}
        {items.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            title={collapsed ? n.label : undefined}
            className={({ isActive }) =>
              cn(
                'group relative flex items-center text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
                collapsed ? 'w-full flex-col gap-1 py-1 text-xs' : 'h-14 gap-3 rounded-full px-4 hover:bg-foreground/8',
                !collapsed && isActive && 'bg-secondary text-secondary-foreground hover:bg-secondary',
                collapsed && isActive && 'text-foreground',
              )
            }
          >
            {collapsed ? (
              <>
                <span className="flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-200 group-hover:bg-foreground/8 group-aria-[current=page]:bg-secondary group-aria-[current=page]:text-secondary-foreground">
                  <n.icon className="size-5" />
                </span>
                <span className="max-w-full truncate">{n.short || n.label}</span>
              </>
            ) : (
              <>
                <n.icon className="size-5" /> {n.label}
              </>
            )}
            {badge(n.to) > 0 && (
              <span
                className={cn('rounded-full bg-brand px-1.5 text-[11px] font-semibold tabular-nums text-brand-foreground', collapsed ? 'absolute right-3 top-0 px-1 text-[10px] leading-4' : 'ml-auto')}
                title={t.newTakesBadge}
              >
                {badge(n.to)}
              </span>
            )}
          </NavLink>
        ))}
        <div className={cn('mt-auto grid w-full gap-1 border-t pt-2', collapsed && 'justify-items-center')}>
          {role === 'owner' || role === 'admin' ? (
            <NavLink to="/account" title={t.yourAccount} className={cn('truncate rounded-full py-2 text-sm text-muted-foreground hover:bg-foreground/8 hover:text-foreground', collapsed ? 'px-2 text-xs' : 'px-4')}>
              {collapsed ? (me.display_name || me.username).slice(0, 2) : me.display_name || me.username}
            </NavLink>
          ) : (
            !collapsed && <span className="truncate px-4 py-2 text-sm text-muted-foreground">{me.display_name || me.username}</span>
          )}
          <button
            onClick={logout}
            className={cn('flex h-10 items-center gap-3 rounded-full text-sm text-muted-foreground hover:bg-foreground/8 hover:text-foreground', collapsed ? 'w-14 justify-center' : 'px-4')}
            title={t.logOut}
            aria-label={t.logOut}
          >
            <LogOut className="size-4" /> {!collapsed && t.logOut}
          </button>
        </div>
        <button
          onClick={() => setCollapsed(!collapsed)}
          className={cn('flex h-10 items-center gap-3 rounded-full text-sm text-muted-foreground hover:bg-foreground/8 hover:text-foreground', collapsed ? 'w-14 justify-center' : 'px-4')}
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
          <Route path="/products/:id" element={<ProductDetail />} />
          <Route path="/research" element={<Research />} />
          <Route path="/commission" element={<Commission />} />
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
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-card shadow-[0_-1px_3px_rgb(0_0_0/0.08)] pb-[env(safe-area-inset-bottom)]">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length + (canNew ? 1 : 0) + 1}, minmax(0, 1fr))` }}>
          {tabs.slice(0, 3).map((n) => <MobileTab key={n.to} {...n} badge={badge(n.to)} />)}
          {canNew && (
            <button onClick={() => nav('/new')} className="flex items-center justify-center" aria-label={t.newEdit}>
              <span className="flex size-12 items-center justify-center rounded-[1rem] bg-brand text-brand-foreground shadow-m3 transition-[border-radius] duration-300 ease-spring active:rounded-[1.75rem]">
                <Plus className="size-6" />
              </span>
            </button>
          )}
          {tabs.slice(3).map((n) => <MobileTab key={n.to} {...n} badge={badge(n.to)} />)}
          <MobileTab to="/account" label={me.display_name || me.username} icon={User} badge={0} />
        </div>
      </nav>
    </div>
    </SidebarCollapsed.Provider>
  )
}

function MobileTab({ to, label, short, icon: Icon, end, badge }: { to: string; label: string; short?: string; icon: typeof Film; end?: boolean; badge: number }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn('group flex min-w-0 flex-col items-center gap-1 px-0.5 pb-3 pt-3 text-[11px] font-medium text-muted-foreground', isActive && 'text-foreground')
      }
    >
      <span className="relative flex h-8 w-full max-w-14 items-center justify-center rounded-full transition-colors duration-200 group-aria-[current=page]:bg-secondary group-aria-[current=page]:text-secondary-foreground">
        <Icon className="size-6" />
        {badge > 0 && (
          <span className="absolute right-2 -top-1 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] font-semibold leading-4 tabular-nums text-brand-foreground">{badge}</span>
        )}
      </span>
      <span className="max-w-full truncate">{short || label}</span>
    </NavLink>
  )
}
