import { useEffect, useState } from 'react'

import { getMiniState, hideMiniWindow, setMiniCollapsed } from '@/lib/tauri'
import { sourceOf } from '@/lib/mini'
import { useSettingsStore } from '@/stores/settings-store'
import { LagButton } from '@/components/mini/lag-button'
import { MiniWindow } from '@/components/mini/mini-window'
import { PlainMini } from '@/components/mini/plain-mini'
import { useMiniLive, useNow } from '@/components/mini/use-mini-live'

export function MiniApp() {
  const { status, tracks } = useMiniLive()
  const now = useNow()
  const detailed = useSettingsStore(s => s.advancedMode)
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    getMiniState()
      .then(state => setCollapsed(state.collapsed))
      .catch(() => {})
  }, [])

  const primary = status?.primary
  const track = primary ? tracks[sourceOf(primary.point)] : undefined

  const handleCollapsedChange = (next: boolean) => {
    setCollapsed(next)
    setMiniCollapsed(next).catch(e => console.warn('[mini] Failed to resize:', e))
  }

  const handleClose = () => {
    hideMiniWindow().catch(e => console.warn('[mini] Failed to close:', e))
  }

  if (!detailed) {
    return (
      <PlainMini
        status={status}
        now={now}
        collapsed={collapsed}
        footer={status?.state === 'live' && <LagButton sessionId={status.sessionId} />}
        onCollapsedChange={handleCollapsedChange}
        onClose={handleClose}
      />
    )
  }

  return (
    <MiniWindow
      status={status}
      samples={track?.samples ?? []}
      sample={track?.last}
      now={now}
      collapsed={collapsed}
      onCollapsedChange={handleCollapsedChange}
      onClose={handleClose}
    />
  )
}
