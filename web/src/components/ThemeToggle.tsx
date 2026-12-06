import { Moon, Sun } from 'lucide-react'
import { useT } from '@/lib/i18n'
import { flipped, setThemePref, useTheme } from '@/lib/theme'

/** The sun/moon button in every page header: flips this device between light and dark. */
export function ThemeToggle() {
  const t = useT().shell.account
  const theme = useTheme()
  const label = theme === 'dark' ? t.toLight : t.toDark
  return (
    <button
      type="button"
      onClick={() => setThemePref(flipped(theme))}
      title={label}
      aria-label={label}
      className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {theme === 'dark' ? <Sun key="sun" className="size-5 animate-in spin-in-45 zoom-in-75 duration-300" /> : <Moon key="moon" className="size-5 animate-in spin-in-45 zoom-in-75 duration-300" />}
    </button>
  )
}
