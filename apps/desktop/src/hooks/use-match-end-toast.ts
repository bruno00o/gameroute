import { useEffect } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'

import * as m from '@/paraglide/messages'
import { getAppSettings, getMatchIncidents, getSessionMatches, onLiveStatus } from '@/lib/tauri'
import { matchEndMessage, shouldAnnounce, summarizeMatch } from '@/lib/match-end'
import { matchStartingAt } from '@/lib/recap'

const TOAST_MS = 30_000

type Match = { sessionId: number; matchStartedAt: string; measured: boolean }

export function useMatchEndToast() {
  const navigate = useNavigate()

  useEffect(() => {
    let current: Match | null = null

    const openMatch = async (match: Match) => {
      const id = String(match.sessionId)
      try {
        const target = matchStartingAt(
          await getSessionMatches(match.sessionId),
          match.matchStartedAt
        )
        if (target) {
          await navigate({
            to: '/sessions/$id/matches/$n',
            params: { id, n: String(target.number) },
          })
          return
        }
      } catch (e) {
        console.warn('[live] Could not find the match to summarise:', e)
      }
      await navigate({ to: '/sessions/$id', params: { id } })
    }

    const announce = async (match: Match) => {
      try {
        const [settings, incidents] = await Promise.all([
          getAppSettings(),
          getMatchIncidents(match.sessionId),
        ])
        const now = Date.now()
        const summary = summarizeMatch(incidents, match.matchStartedAt, now)
        if (!shouldAnnounce(settings.alerts.recap, summary)) return
        const { title, description } = matchEndMessage(summary)
        toast.info(title, {
          description,
          duration: TOAST_MS,
          action: {
            label: m.match_open(),
            onClick: () => void openMatch(match),
          },
        })
      } catch (e) {
        console.warn('[live] Could not announce the end of the match:', e)
      }
    }

    const unlisten = onLiveStatus(status => {
      const next = status?.matchStartedAt
        ? {
            sessionId: status.sessionId,
            matchStartedAt: status.matchStartedAt,
            measured: status.state === 'live' && status.status !== 'unmeasured',
          }
        : null
      const previous = current
      const same =
        previous != null &&
        next?.sessionId === previous.sessionId &&
        next.matchStartedAt === previous.matchStartedAt
      current = same ? { ...next!, measured: next!.measured || previous.measured } : next
      if (previous?.measured && !same) void announce(previous)
    })

    return () => {
      void unlisten.then(off => off())
    }
  }, [navigate])
}
