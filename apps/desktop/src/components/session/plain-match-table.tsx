import { useMemo } from 'react'

import * as m from '@/paraglide/messages'
import type { SessionMatch, SeverityThresholds, TracerouteWithHops } from '@/types/backend'
import { isTrouble, matchPlace, matchState } from '@/lib/answer'
import { formatClock, formatDuration } from '@/lib/format'
import { severityRank } from '@/lib/matches'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusPill } from '@/components/status/status-pill'

function PlainMatchTable({
  matches,
  traceroutes,
  thresholds,
  onSelect,
}: {
  matches: SessionMatch[]
  traceroutes: TracerouteWithHops[]
  thresholds?: SeverityThresholds | null
  onSelect?: (match: SessionMatch) => void
}) {
  const columns = useMemo<DataTableColumn<SessionMatch>[]>(
    () => [
      {
        key: 'number',
        label: m.plain_col_match(),
        render: match => (
          <span className="font-medium">{m.match_title({ number: String(match.number) })}</span>
        ),
      },
      {
        key: 'startedAt',
        label: m.matches_col_start(),
        render: match => formatClock(match.startedAt),
      },
      {
        key: 'status',
        label: m.plain_col_connection(),
        sortValue: match => severityRank(match.status),
        render: match => (
          <StatusPill status={match.status} size="sm">
            {[
              matchState(match, thresholds),
              isTrouble(match.status) && matchPlace(match, traceroutes, thresholds),
            ]
              .filter(Boolean)
              .join(', ')}
          </StatusPill>
        ),
      },
      {
        key: 'durationSecs',
        label: m.matches_col_duration(),
        align: 'end',
        mono: true,
        render: match => formatDuration(match.durationSecs),
      },
    ],
    [traceroutes, thresholds]
  )

  return (
    <DataTable
      columns={columns}
      rows={matches}
      getRowId={match => String(match.periodId)}
      defaultSort={{ key: 'number', dir: 'asc' }}
      onRowClick={onSelect}
    />
  )
}

export { PlainMatchTable }
