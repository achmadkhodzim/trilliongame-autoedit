import { Activity as ActivityIcon, Clapperboard, FolderOpen, Package, Palette, Plus, Settings as SettingsIcon } from 'lucide-react'
import { NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import Activity from '@/pages/Activity'
import Files from '@/pages/Files'
import JobDetail from '@/pages/JobDetail'
import Jobs from '@/pages/Jobs'
import NewJob from '@/pages/NewJob'
import Products from '@/pages/Products'
import Settings from '@/pages/Settings'
import Templates from '@/pages/Templates'

const NAV = [
  { to: '/', label: 'Jobs', icon: Clapperboard, end: true },
  { to: '/activity', label: 'Activity', icon: ActivityIcon },
  { to: '/files', label: 'Files', icon: FolderOpen },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/templates', label: 'Templates', icon: Palette },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
]

export default function App() {
  const nav = useNavigate()
  return (
    <div className="min-h-dvh md:flex">
      {/* desktop sidebar */}
      <aside className="hidden md:flex w-56 shrink-0 flex-col gap-1 border-r p-4 sticky top-0 h-dvh">
        <div className="flex items-center gap-2 px-2 pb-4">
          <Logo />
          <span className="font-semibold tracking-tight">AutoEdit</span>
        </div>
        <Button className="mb-3" onClick={() => nav('/new')}>
          <Plus /> New edit
        </Button>
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground',
                isActive && 'bg-accent text-foreground font-medium',
              )
            }
          >
            <n.icon className="size-4" /> {n.label}
          </NavLink>
        ))}
      </aside>

      <main className="flex-1 min-w-0 pb-24 md:pb-8">
        <Routes>
          <Route path="/" element={<Jobs />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/files" element={<Files />} />
          <Route path="/new" element={<NewJob />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
          <Route path="/products" element={<Products />} />
          <Route path="/templates" element={<Templates />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>

      {/* mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t bg-background/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-7">
          {NAV.slice(0, 3).map((n) => <MobileTab key={n.to} {...n} />)}
          <button
            onClick={() => nav('/new')}
            className="flex items-center justify-center"
            aria-label="New edit"
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg">
              <Plus className="size-6" />
            </span>
          </button>
          {NAV.slice(3).map((n) => <MobileTab key={n.to} {...n} />)}
        </div>
      </nav>
    </div>
  )
}

function MobileTab({ to, label, icon: Icon, end }: (typeof NAV)[number]) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn('flex flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground', isActive && 'text-primary')
      }
    >
      <Icon className="size-5" />
      {label}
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
