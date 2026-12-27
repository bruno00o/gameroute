import type { ReactNode } from 'react'
import { RiArrowDownSLine, RiArrowUpSLine, RiCloseLine } from '@remixicon/react'

import * as m from '@/paraglide/messages'
import type { LiveStatus } from '@/types/backend'
import { miniAnswer } from '@/lib/mini-answer'
import { LogoMark } from '@/components/logo-mark'
import { MiniIconButton } from '@/components/mini/mini-icon-button'
import { SeverityGlyph } from '@/components/status/severity-glyph'

type PlainMiniProps = {
  status: LiveStatus | null
  now: number
  collapsed: boolean
  footer?: ReactNode
  onCollapsedChange: (collapsed: boolean) => void
  onClose: () => void
}

export function PlainMini({
  status,
  now,
  collapsed,
  footer,
  onCollapsedChange,
  onClose,
}: PlainMiniProps) {
  const answer = miniAnswer(status, now)

  if (collapsed) {
    return (
      <div
        data-slot="mini-window"
        data-collapsed=""
        data-tauri-drag-region
        aria-label={m.mini_window_label()}
        className="bg-surface-raised flex h-screen items-center gap-2.5 overflow-hidden pr-1.5 pl-3 select-none"
      >
        {answer.status && <SeverityGlyph status={answer.status} size={10} />}
        <span
          role="status"
          data-tauri-drag-region
          className="text-ui text-foreground min-w-0 flex-1 truncate font-semibold"
        >
          {answer.short}
        </span>
        {answer.ping && (
          <span className="text-data text-foreground font-mono tabular-nums">{answer.ping}</span>
        )}
        <MiniIconButton label={m.mini_expand()} onClick={() => onCollapsedChange(false)}>
          <RiArrowUpSLine />
        </MiniIconButton>
      </div>
    )
  }

  return (
    <section
      data-slot="mini-window"
      aria-label={m.mini_window_label()}
      className="bg-surface-raised flex h-screen flex-col overflow-hidden px-3.5 pb-3 select-none"
    >
      <div data-tauri-drag-region className="-mr-1.5 flex h-[34px] shrink-0 items-center gap-2">
        <LogoMark aria-hidden="true" className="text-foreground size-[18px]" />
        <span
          data-tauri-drag-region
          className="text-label text-foreground min-w-0 flex-1 truncate font-semibold"
        >
          {status?.gameName ?? 'GameRoute'}
        </span>
        <MiniIconButton label={m.mini_collapse()} onClick={() => onCollapsedChange(true)}>
          <RiArrowDownSLine />
        </MiniIconButton>
        <MiniIconButton label={m.mini_close()} onClick={onClose}>
          <RiCloseLine />
        </MiniIconButton>
      </div>

      <div data-tauri-drag-region className="flex flex-1 flex-col gap-1.5 pt-1.5">
        <div className="flex items-center justify-between gap-3">
          <p
            role="status"
            data-slot="mini-state"
            data-status={answer.status ?? undefined}
            className="text-foreground flex min-w-0 items-center gap-2.5 text-[18px]/[24px] font-[650]"
          >
            {answer.status && <SeverityGlyph status={answer.status} size={13} />}
            <span>{answer.title}</span>
          </p>
          {answer.ping && (
            <span
              data-slot="mini-value"
              className="text-foreground shrink-0 font-mono text-[22px]/[24px] font-medium tracking-[-0.02em] tabular-nums"
            >
              {answer.ping}
            </span>
          )}
        </div>
        <p data-slot="mini-text" className="text-ui text-muted-foreground">
          {answer.text}
        </p>
      </div>

      {footer && <div className="flex h-8 shrink-0 items-center justify-between">{footer}</div>}
    </section>
  )
}
