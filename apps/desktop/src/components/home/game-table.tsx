import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'

import * as m from '@/paraglide/messages'
import { matchCount, matchesHit } from '@/lib/answer'
import type { HomeGame } from '@/lib/home-answer'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusPill } from '@/components/status/status-pill'

function GameTable({ games, loading = false }: { games: HomeGame[]; loading?: boolean }) {
  const columns = useMemo<DataTableColumn<HomeGame>[]>(
    () => [
      {
        key: 'name',
        label: m.sessions_col_game(),
        sortable: false,
        render: game => <span className="font-medium">{game.name}</span>,
      },
      {
        key: 'status',
        label: m.plain_col_connection(),
        sortable: false,
        render: game => (
          <StatusPill status={game.status} size="sm">
            {game.word}
          </StatusPill>
        ),
      },
      {
        key: 'matchCount',
        label: m.sessions_col_matches(),
        sortable: false,
        render: game =>
          game.affected > 0
            ? matchesHit(game.affected, game.matchCount)
            : matchCount(game.matchCount),
      },
      {
        key: 'ping',
        label: m.matches_col_ping(),
        sortable: false,
        render: game => game.ping,
      },
      {
        key: 'last',
        label: m.plain_home_last(),
        sortable: false,
        render: game =>
          game.last ? (
            <Link
              to="/sessions/$id/matches/$n"
              params={{
                id: String(game.last.incident.sessionId),
                n: String(game.last.incident.matchNumber),
              }}
              className="text-foreground decoration-line-strong hover:decoration-foreground underline underline-offset-4"
            >
              {game.last.text}
            </Link>
          ) : (
            <span className="text-muted-foreground">{m.plain_home_no_problem()}</span>
          ),
      },
    ],
    []
  )

  return <DataTable columns={columns} rows={games} getRowId={game => game.name} loading={loading} />
}

export { GameTable }
