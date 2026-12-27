import { useEffect, useState } from 'react'

import * as m from '@/paraglide/messages'
import type { FeltLag } from '@/types/backend'
import { formatClock } from '@/lib/format'
import { addFeltLag, removeFeltLag } from '@/lib/tauri'
import { Button } from '@/components/ui/button'

const NOTED_MS = 10_000

export function LagButton({ sessionId }: { sessionId: number }) {
  const [noted, setNoted] = useState<FeltLag | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!noted) return
    const timer = setTimeout(() => setNoted(null), NOTED_MS)
    return () => clearTimeout(timer)
  }, [noted])

  const run = async (action: () => Promise<FeltLag | null>) => {
    setBusy(true)
    setFailed(false)
    try {
      setNoted(await action())
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (noted) {
    return (
      <>
        <span role="status" className="text-ui text-foreground font-semibold">
          {m.felt_lag_noted({ time: formatClock(noted.feltAt) })}
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => run(() => removeFeltLag(noted.id).then(() => null))}
        >
          {m.felt_lag_undo()}
        </Button>
      </>
    )
  }

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => run(() => addFeltLag(sessionId, new Date().toISOString(), true))}
      >
        {m.felt_lag_button()}
      </Button>
      {failed && (
        <span role="alert" className="text-label text-muted-foreground truncate pl-2">
          {m.felt_lag_failed()}
        </span>
      )}
    </>
  )
}
