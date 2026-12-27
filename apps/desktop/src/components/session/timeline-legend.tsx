import * as m from '@/paraglide/messages'
import type { Severity } from '@/types/backend'
import { severityLabel } from '@/lib/matches'
import { SeverityGlyph } from '@/components/status/severity-glyph'

const FLAGGED = ['watch', 'degraded', 'critical'] as const

export function TimelineLegend({ statuses }: { statuses: Severity[] }) {
  const present = new Set(statuses)

  return (
    <>
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="bg-measured size-2.5" />
        {m.recap_legend_ok()}
      </span>
      {FLAGGED.filter(status => present.has(status)).map(status => (
        <span key={status} className="flex items-center gap-1.5">
          <SeverityGlyph status={status} size={9} />
          {severityLabel(status)}
        </span>
      ))}
      {present.has('unmeasured') && (
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 bg-[repeating-linear-gradient(45deg,var(--line-strong)_0_1.5px,transparent_1.5px_5px)]"
          />
          {m.recap_legend_unmeasured()}
        </span>
      )}
    </>
  )
}
