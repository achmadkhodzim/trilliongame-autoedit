import { LogOut } from 'lucide-react'
import { ExtensionKey } from '@/components/ExtensionKey'
import { Page, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { useLogout, useMe } from '@/lib/me'

export default function Account() {
  const me = useMe().data
  const logout = useLogout()
  return (
    <>
      <PageHeader title="Your account" sub={me ? `${me.display_name || me.username} · ${me.role}` : undefined} />
      <Page className="grid max-w-xl gap-4">
        {(me?.role === 'owner' || me?.role === 'admin') && <ExtensionKey />}
        <Button variant="outline" className="w-fit" onClick={logout}>
          <LogOut /> Log out
        </Button>
      </Page>
    </>
  )
}
