import { Languages, LogOut, SunMoon } from 'lucide-react'
import { toast } from 'sonner'
import { ExtensionKey } from '@/components/ExtensionKey'
import { LanguageSwitch } from '@/components/LanguageSwitch'
import { Segmented } from '@/components/Segmented'
import { Page, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { msgs, setLang, useLang, useT, type Lang } from '@/lib/i18n'
import { useLogout, useMe, useSaveLanguage } from '@/lib/me'
import { setThemePref, THEME_PREFS, useThemePref } from '@/lib/theme'

export default function Account() {
  const me = useMe().data
  const logout = useLogout()
  const T = useT()
  const t = T.shell.account
  const lang = useLang()
  const save = useSaveLanguage()
  const theme = useThemePref()
  const pick = (l: Lang) => {
    setLang(l) // the page switches right away; the server copy follows
    save.mutate(l, {
      onSuccess: () => toast.success(msgs(l).shell.account.languageSaved),
      onError: (e) => toast.error(msgs(l).shell.account.languageNotSaved((e as Error).message)),
    })
  }
  return (
    <>
      <PageHeader title={t.title} sub={me ? `${me.display_name || me.username} · ${T.common.role[me.role] ?? me.role}` : undefined} />
      <Page className="grid max-w-xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Languages className="size-4" /> {t.language}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            <LanguageSwitch value={lang} onChange={pick} label={t.language} className="max-w-none" />
            <p className="text-xs text-muted-foreground">{t.languageHint}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <SunMoon className="size-4" /> {t.theme}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            <Segmented value={theme} onChange={setThemePref} label={t.theme} className="max-w-none" options={THEME_PREFS.map((p) => ({ value: p, label: t.themes[p] }))} />
            <p className="text-xs text-muted-foreground">{t.themeHint}</p>
          </CardContent>
        </Card>
        {(me?.role === 'owner' || me?.role === 'admin') && <ExtensionKey />}
        <Button variant="outline" className="w-fit" onClick={logout}>
          <LogOut /> {T.shell.nav.logOut}
        </Button>
      </Page>
    </>
  )
}
