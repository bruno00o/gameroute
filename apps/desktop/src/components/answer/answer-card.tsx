import { useId, type ReactNode } from 'react'
import { RiFileCopyLine } from '@remixicon/react'

import * as m from '@/paraglide/messages'
import type { Answer } from '@/lib/answer'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { AnswerPath } from '@/components/answer/answer-path'
import { SeverityGlyph } from '@/components/status/severity-glyph'

type AnswerCardProps = {
  answer: Omit<Answer, 'steps'> & Partial<Pick<Answer, 'steps'>>
  aside?: ReactNode
  action?: ReactNode
  onPrepareReport?: () => void
  className?: string
}

function AnswerCard({ answer, aside, action, onPrepareReport, className }: AnswerCardProps) {
  const titleId = useId()
  const { status, title, lead, steps = [], advice, report } = answer
  const reportAction = report && onPrepareReport && (
    <Button variant="primary" size="lg" onClick={onPrepareReport}>
      <RiFileCopyLine data-icon="inline-start" />
      {m.plain_report_for({ isp: report })}
    </Button>
  )

  return (
    <section
      data-slot="answer"
      data-status={status}
      aria-labelledby={titleId}
      className={cn('bg-card flex flex-col gap-5 rounded-sm border p-7 max-sm:p-5', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3">
          <h2
            id={titleId}
            className="text-display text-foreground flex items-start gap-3.5 font-stretch-[112%] text-balance"
          >
            <SeverityGlyph status={status} size={20} className="mt-[7px]" />
            <span>{title}</span>
          </h2>
          {lead.length > 0 && (
            <p
              data-slot="answer-lead"
              className="text-muted-foreground max-w-[65ch] text-[16px]/[25px] text-pretty"
            >
              {lead.join(' ')}
            </p>
          )}
        </div>
        {aside}
      </div>
      {steps.length > 0 && <AnswerPath steps={steps} />}
      {advice ? (
        <div
          data-slot="answer-advice"
          className="flex flex-wrap items-center justify-between gap-4 border-t pt-5"
        >
          <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
            <h3 className="text-heading text-foreground">{m.live_advice_label()}</h3>
            <p className="text-body text-muted-foreground max-w-[65ch]">{advice}</p>
          </div>
          {(action || reportAction) && (
            <div className="flex flex-wrap items-center gap-2">
              {action}
              {reportAction}
            </div>
          )}
        </div>
      ) : (
        action && <div className="flex">{action}</div>
      )}
    </section>
  )
}

export { AnswerCard, type AnswerCardProps }
