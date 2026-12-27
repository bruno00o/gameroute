import * as m from '@/paraglide/messages'
import type { MatchIncident, RecapMode } from '@/types/backend'
import {
  clearedSentence,
  connectionState,
  isSevere,
  isTrouble,
  operatorsOf,
  plainDuration,
  troublePlace,
} from '@/lib/answer'

export type MatchEndKind = 'clean' | 'watch' | 'degraded' | 'critical'

export type MatchEndSummary = {
  kind: MatchEndKind
  seconds: number
  worst: MatchIncident | null
}

function secondsBetween(from: string, to: string | number): number {
  const end = typeof to === 'number' ? to : new Date(to).getTime()
  return Math.max(0, Math.round((end - new Date(from).getTime()) / 1000))
}

function lengthOf(incident: MatchIncident, now: number): number {
  return secondsBetween(incident.startedAt, incident.endedAt ?? now)
}

export function summarizeMatch(
  incidents: MatchIncident[],
  matchStartedAt: string,
  now: number
): MatchEndSummary {
  const during = incidents.filter(
    incident => incident.matchStartedAt === matchStartedAt && isTrouble(incident.status)
  )
  const severe = during.filter(incident => isSevere(incident.status))
  const felt = severe.length > 0 ? severe : during
  const seconds = felt.reduce((total, incident) => total + lengthOf(incident, now), 0)
  const worst =
    [...felt].sort(
      (a, b) =>
        Number(b.status === 'critical') - Number(a.status === 'critical') ||
        lengthOf(b, now) - lengthOf(a, now)
    )[0] ?? null
  const kind = !worst
    ? 'clean'
    : worst.status === 'critical' || worst.status === 'degraded'
      ? worst.status
      : 'watch'
  return { kind, seconds, worst }
}

export function shouldAnnounce(recap: RecapMode, summary: MatchEndSummary): boolean {
  if (recap === 'never') return false
  return recap === 'always' || summary.kind === 'degraded' || summary.kind === 'critical'
}

export function matchEndMessage(summary: MatchEndSummary): { title: string; description: string } {
  const { kind, seconds, worst } = summary
  if (kind === 'clean' || !worst) {
    return { title: m.match_end_title_clean(), description: m.match_end_body_clean() }
  }
  const { zone } = worst
  const operators = operatorsOf(zone, worst.operator)
  const where = troublePlace(zone, operators)
  const trouble = m.plain_title_for({
    state: connectionState(worst.status, worst.cause),
    duration: plainDuration(seconds),
  })
  return {
    title: m.match_end_title_trouble({ trouble }),
    description: where
      ? [`${m.plain_title_was({ where })}.`, clearedSentence(zone, operators)]
          .filter(Boolean)
          .join(' ')
      : m.plain_lead_unlocated(),
  }
}
