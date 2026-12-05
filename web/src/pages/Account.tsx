import { ExtensionKey } from '@/components/ExtensionKey'
import { Page, PageHeader } from '@/components/common'
import { useMe } from '@/lib/me'

export default function Account() {
  const me = useMe().data
  return (
    <>
      <PageHeader title="Your account" sub={me ? `${me.display_name || me.username} · ${me.role}` : undefined} />
      <Page className="grid max-w-xl gap-4">
        <ExtensionKey />
      </Page>
    </>
  )
}
