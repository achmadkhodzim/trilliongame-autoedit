import { Clapperboard, FolderOpen, LayoutDashboard, Package, Palette, PanelLeftClose, PanelLeftOpen, Plus, Settings as SettingsIcon } from 'lucide-react'
import { useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useNewTakeAlerts } from '@/lib/newTakes'
import { useTaskAlerts } from '@/lib/taskAlerts'
import { cn } from '@/lib/utils'
import Dashboard from '@/pages/Dashboard'
import Files from '@/pages/Files'
import JobDetail from '@/pages/JobDetail'
import Jobs from '@/pages/Jobs'
import NewJob from '@/pages/NewJob'
import Products from '@/pages/Products'
import Settings from '@/pages/Settings'
import Templates from '@/pages/Templates'
import TimelineEdit from '@/pages/TimelineEdit'

const NAV = [
  { to: '/', label: 'Dashboard', short: 'Home', icon: LayoutDashboard, end: true },
  { to: '/jobs', label: 'Jobs', icon: Clapperboard },
  { to: '/files', label: 'Files', icon: FolderOpen },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/templates', label: 'Templates', icon: Palette },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
]

export default function App() {
  const nav = useNavigate()
  const path = useLocation().pathname
  useTaskAlerts((link) => nav(link))
  const fresh = useNewTakeAlerts(path === '/new' || path === '/files', () => nav('/'))
  const badge = (to: string) => (to === '/' && fresh > 0 && path !== '/' ? fresh : 0)
  const [collapsed, setCollapsedState] = useState(() => localStorage.getItem('sidebar.collapsed') === '1')
  const setCollapsed = (v: boolean) => {
    localStorage.setItem('sidebar.collapsed', v ? '1' : '0')
    setCollapsedState(v)
  }
  return (
    <div className="min-h-dvh md:flex">
      {/* desktop sidebar */}
      <aside className={cn('hidden md:flex shrink-0 flex-col gap-1 border-r sticky top-0 h-dvh transition-[width]', collapsed ? 'w-16 p-2.5' : 'w-56 p-4')}>
        <div className={cn('flex items-center gap-2 pb-4', collapsed ? 'justify-center pt-1.5' : 'px-2')}>
          <Logo />
          {!collapsed && <span className="font-semibold tracking-tight">AutoEdit</span>}
        </div>
        <Button className="mb-3" size={collapsed ? 'icon' : 'default'} onClick={() => nav('/new')} title={collapsed ? 'New edit' : undefined} aria-label="New edit">
          <Plus /> {!collapsed && 'New edit'}
        </Button>
        {NAV.map((n) => (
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
                title="New takes since you last opened the Dashboard"
              >
                {badge(n.to)}
              </span>
            )}
          </NavLink>
        ))}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className={cn('mt-auto flex items-center gap-3 rounded-md py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground', collapsed ? 'justify-center' : 'px-3')}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> Collapse</>}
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
        </Routes>
      </main>

      {/* mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t bg-background/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-7">
          {NAV.slice(0, 3).map((n) => <MobileTab key={n.to} {...n} badge={badge(n.to)} />)}
          <button
            onClick={() => nav('/new')}
            className="flex items-center justify-center"
            aria-label="New edit"
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg">
              <Plus className="size-6" />
            </span>
          </button>
          {NAV.slice(3).map((n) => <MobileTab key={n.to} {...n} badge={badge(n.to)} />)}
        </div>
      </nav>
    </div>
  )
}

function MobileTab({ to, label, short, icon: Icon, end, badge }: (typeof NAV)[number] & { short?: string; badge: number }) {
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

export function Logo() {
  return (
    <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <Clapperboard className="size-4" />
    </span>
  )
}
