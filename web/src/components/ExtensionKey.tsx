import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api } from '@/lib/api'
import { useMe } from '@/lib/me'

/** The Chrome helper's key: made here, shown once. */
export function ExtensionKey() {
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
      toast.success('Key removed')
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(key ?? '')
      toast.success('Copied')
    } catch {
      toast.error('Could not copy. Select the key and copy it by hand.')
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4" /> Extension key
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {key && (
          <div className="grid gap-2 rounded-lg border border-primary bg-primary/10 p-3">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-sm">{key}</code>
              <Button size="sm" variant="outline" onClick={copy}>
                <Copy /> Copy
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Paste it in the Chrome helper's settings. It isn't shown again.</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={make.isPending} onClick={() => make.mutate()}>
            {me?.has_api_key || key ? 'Make a new key' : 'Make a key'}
          </Button>
          {me?.has_api_key && (
            <Button size="sm" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Remove key
            </Button>
          )}
          {!me?.has_api_key && !key && <span className="text-xs text-muted-foreground">No key yet.</span>}
        </div>
      </CardContent>
    </Card>
  )
}
