import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMe } from '@/lib/me'

/** The Chrome helper's key: made here, shown once. */
export function ExtensionKey() {
  const t = useT()
  const k = t.accounts.extensionKey
  const qc = useQueryClient()
  const me = useMe().data
  const [key, setKey] = useState<string | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] })
  const make = useMutation({
    mutationFn: () => api.post<{ key: string }>('/api/me/api-key'),
    onSuccess: (r) => {
      setKey(r.key)
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const remove = useMutation({
    mutationFn: () => api.del('/api/me/api-key'),
    onSuccess: () => {
      setKey(null)
      refresh()
      toast.success(k.removed)
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(key ?? '')
      toast.success(t.common.copied)
    } catch {
      toast.error(k.copyFailed)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4" /> {k.title}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {key && (
          <div className="grid gap-2 rounded-lg border border-primary bg-primary/10 p-3">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-sm">{key}</code>
              <Button size="sm" variant="outline" onClick={copy}>
                <Copy /> {t.common.copy}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{k.pasteHint}</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={make.isPending} onClick={() => make.mutate()}>
            {me?.has_api_key || key ? k.makeNew : k.make}
          </Button>
          {me?.has_api_key && (
            <Button size="sm" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {k.remove}
            </Button>
          )}
          {!me?.has_api_key && !key && <span className="text-xs text-muted-foreground">{k.none}</span>}
        </div>
      </CardContent>
    </Card>
  )
}
