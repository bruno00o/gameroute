import { Fragment } from 'react'
import {
  RiArrowRightLine,
  RiGlobalLine,
  RiHome4Line,
  RiServerLine,
  RiShareForwardLine,
  type RemixiconComponentType,
} from '@remixicon/react'

import * as m from '@/paraglide/messages'
import type { RouteZone, Severity } from '@/types/backend'
import type { AnswerStep } from '@/lib/answer'
import { cn } from '@/lib/utils'
import { SeverityGlyph } from '@/components/status/severity-glyph'

const icons: Record<RouteZone, RemixiconComponentType> = {
  home: RiHome4Line,
  isp: RiGlobalLine,
  transit: RiShareForwardLine,
  service: RiServerLine,
}

const guiltyBox: Partial<Record<Severity, string>> = {
  watch: 'border-watch bg-watch-soft',
  degraded: 'border-degraded bg-degraded-soft',
  critical: 'border-critical bg-critical-soft',
}

function Step({ step }: { step: AnswerStep }) {
  const Icon = icons[step.zone]
  return (
    <li
      data-zone={step.zone}
      data-status={step.status}
      aria-current={step.guilty || undefined}
      className={cn(
        'bg-muted flex min-w-0 flex-[1_1_0%] flex-col gap-3 rounded-sm border px-5 pt-4 pb-5',
        step.guilty && guiltyBox[step.status]
      )}
    >
      <div className="flex items-center gap-3">
        <Icon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
        <div className="flex min-w-0 flex-col">
          <span className="text-heading text-foreground">{step.name}</span>
          {step.detail && <span className="text-label text-muted-foreground">{step.detail}</span>}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-foreground flex items-center gap-2 text-[16px]/[22px] font-semibold">
          <SeverityGlyph status={step.status} size={13} />
          <span>{step.word}</span>
        </p>
        <p className="text-body text-muted-foreground">{step.note}</p>
      </div>
    </li>
  )
}

function AnswerPath({ steps }: { steps: AnswerStep[] }) {
  return (
    <div className="@container">
      <ol
        data-slot="answer-path"
        aria-label={m.plain_path_label()}
        className={cn(
          'flex flex-col gap-3',
          steps.length > 3 ? '@min-[900px]:flex-row' : '@min-[640px]:flex-row'
        )}
      >
        {steps.map((step, index) => (
          <Fragment key={step.zone}>
            {index > 0 && (
              <li
                aria-hidden="true"
                className={cn(
                  'text-ink-subtle hidden items-center',
                  steps.length > 3 ? '@min-[900px]:flex' : '@min-[640px]:flex'
                )}
              >
                <RiArrowRightLine className="size-5" />
              </li>
            )}
            <Step step={step} />
          </Fragment>
        ))}
      </ol>
    </div>
  )
}

export { AnswerPath }
