import * as m from '@/paraglide/messages'
import type { ServerIncident, ServerSummary, ServerSummaryItem, Severity } from '@/types/backend'
import {
  clearedSentence,
  connectionState,
  faultAnswer,
  isSevere,
  isTrouble,
  operatorsOf,
  shortState,
  troublePlace,
  unmeasuredSentence,
  type Answer,
} from '@/lib/answer'
import { formatDay, formatMs } from '@/lib/format'
import { formatLoss, present, severityRank } from '@/lib/matches'
import { incidentWhen } from '@/lib/server-summary'

const AS_USUAL_MS = 10

export type HomeAnswer = Omit<Answer, 'steps'> & { incident: ServerIncident | null }

export type HomeGame = {
  name: string
  status: Severity
  word: string
  matchCount: number
  measured: number
  affected: number
  ping: string | null
  last: { incident: ServerIncident; text: string } | null
}

function worse(a: ServerIncident, b: ServerIncident): ServerIncident {
  const gap = severityRank(b.status) - severityRank(a.status)
  if (gap !== 0) return gap > 0 ? b : a
  return b.startedAt > a.startedAt ? b : a
}

function worstOf(servers: ServerSummaryItem[]): ServerIncident | null {
  return servers.reduce<ServerIncident | null>((worst, { worstIncident }) => {
    if (!worst || !worstIncident) return worst ?? worstIncident
    return worse(worst, worstIncident)
  }, null)
}

function sum(servers: ServerSummaryItem[], count: (server: ServerSummaryItem) => number): number {
  return servers.reduce((total, server) => total + count(server), 0)
}

function byGame(servers: ServerSummaryItem[]): Map<string, ServerSummaryItem[]> {
  const games = new Map<string, ServerSummaryItem[]>()
  for (const server of servers) {
    games.set(server.gameName, [...(games.get(server.gameName) ?? []), server])
  }
  return games
}

export function incidentPlace(incident: ServerIncident): string | null {
  return troublePlace(incident.zone, operatorsOf(incident.zone, incident.operator))
}

function overUsual(server: ServerSummaryItem): number | null {
  if (!server.recent || server.usual.medianMs == null) return null
  return server.recent.medianMs - server.usual.medianMs
}

function isSlower(server: ServerSummaryItem): boolean {
  return (overUsual(server) ?? 0) >= AS_USUAL_MS
}

function incidentAnswer(
  incident: ServerIncident,
  servers: ServerSummaryItem[],
  now: Date
): HomeAnswer {
  const { status, cause, zone, operator } = incident
  const operators = operatorsOf(zone, operator)
  const where = troublePlace(zone, operators)
  const owner = servers.find(server => server.worstIncident === incident)!
  const own = servers.filter(server => server.gameName === owner.gameName)
  const affected = sum(own, server => server.troubledCount)
  const state = connectionState(status, cause)
  const when = incidentWhen(incident.startedAt, now)
  const params = {
    affected: String(affected),
    count: String(sum(own, server => server.measuredCount)),
    game: owner.gameName,
  }
  return {
    status,
    title: where
      ? m.plain_home_hit_where({ state, when, where })
      : m.plain_home_hit({ state, when }),
    lead: present([
      where ? clearedSentence(zone, operators) : zone && m.plain_lead_unlocated(),
      affected === 1 ? m.plain_home_hit_body_one(params) : m.plain_home_hit_body_other(params),
    ]),
    ...faultAnswer({ status, zone, operators }),
    incident,
  }
}

function medianAnswer(server: ServerSummaryItem): HomeAnswer {
  const status = server.status!
  const { medianMs, lossPct } = server.recent!
  const usualMs = server.usual.medianMs
  const lossy = server.cause === 'loss'
  const ping = formatMs(medianMs, { digits: 0 })
  const problem = lossy
    ? m.home_problem_other()
    : usualMs == null
      ? m.home_problem_high()
      : m.home_problem_slower()
  return {
    status,
    title: m.home_verdict_problem({ game: server.gameName, problem, when: m.home_this_week() }),
    lead: [
      lossy
        ? m.plain_home_loss({ loss: formatLoss(lossPct) })
        : usualMs == null
          ? m.plain_home_high({ ping })
          : m.plain_home_slower({ ping, usual: formatMs(usualMs, { digits: 0 }) }),
    ],
    advice: null,
    report: null,
    incident: null,
  }
}

export function homeAnswer(
  summary: Pick<ServerSummary, 'servers'>,
  now: Date = new Date()
): HomeAnswer | null {
  const played = summary.servers.filter(server => server.matchCount > 0)
  if (played.length === 0) return null
  const nothing = { advice: null, report: null, incident: null }

  const measured = played.filter(server => server.recent != null)
  const worst = worstOf(played)
  if (worst && isSevere(worst.status)) return incidentAnswer(worst, played, now)

  if (measured.length === 0) {
    const count = sum(played, server => server.matchCount)
    return {
      ...nothing,
      status: 'unmeasured',
      title:
        count === 1
          ? m.home_verdict_unmeasured_one()
          : m.verdict_title_unmeasured_other({ count: String(count) }),
      lead: [m.plain_home_unmeasured()],
    }
  }

  const troubled = measured
    .filter(server => isTrouble(server.status))
    .sort((a, b) => severityRank(b.status!) - severityRank(a.status!))
  if (troubled.length > 0) return medianAnswer(troubled[0])

  const count = sum(played, server => server.measuredCount)
  const missing = sum(played, server => server.matchCount) - count
  const params = { count: String(count) }
  const minor = sum(measured, server => server.troubledCount)
  const minorParams = { count: String(minor) }
  const known = measured.filter(server => server.usual.medianMs != null)
  const asUsual = known.length > 0 && !known.some(isSlower)
  return {
    ...nothing,
    status: 'ok',
    title:
      missing > 0
        ? count === 1
          ? m.plain_home_ok_measured_one()
          : m.plain_home_ok_measured_other(params)
        : count === 1
          ? m.plain_home_ok_one()
          : m.plain_home_ok_other(params),
    lead: present([
      minor === 0
        ? asUsual
          ? m.plain_home_clear_usual()
          : m.plain_home_clear()
        : minor === 1
          ? m.plain_home_minor_one(minorParams)
          : m.plain_home_minor_other(minorParams),
      unmeasuredSentence(missing),
    ]),
  }
}

function gamePing(servers: ServerSummaryItem[]): string | null {
  const main = servers
    .filter(server => server.recent != null)
    .sort((a, b) => b.matchCount - a.matchCount)[0]
  if (!main) return null
  const over = overUsual(main)
  const partial = main.basis != null && !main.basis.atDestination
  if (over != null && Math.abs(over) < AS_USUAL_MS) {
    return partial
      ? m.plain_ping_as_usual()
      : m.plain_home_ping_usual({ ping: formatMs(main.recent!.medianMs, { digits: 0 }) })
  }
  const value = formatMs(main.recent!.medianMs, { digits: 0 })
  const ping = partial ? m.plain_at_least({ value }) : value
  return main.usual.medianMs == null
    ? ping
    : m.plain_home_ping_over({ ping, usual: formatMs(main.usual.medianMs, { digits: 0 }) })
}

function lastProblem(servers: ServerSummaryItem[]): HomeGame['last'] {
  const incident = servers
    .flatMap(server => server.lastIncident ?? [])
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  if (!incident) return null
  const date = formatDay(incident.startedAt)
  const where = incidentPlace(incident)
  return { incident, text: where ? m.plain_home_last_where({ date, where }) : date }
}

export function homeGames(servers: ServerSummaryItem[]): HomeGame[] {
  return [...byGame(servers)].flatMap(([name, all]) => {
    const played = all.filter(server => server.matchCount > 0)
    if (played.length === 0) return []
    const worst = worstOf(played)
    const rated = played.reduce((best, server) =>
      severityRank(server.status ?? 'unmeasured') > severityRank(best.status ?? 'unmeasured')
        ? server
        : best
    )
    const lately = rated.status ?? 'unmeasured'
    const byIncident = worst != null && severityRank(worst.status) >= severityRank(lately)
    const status = byIncident ? worst.status : lately
    const cause = byIncident ? worst.cause : rated.cause
    return [
      {
        name,
        status,
        word: shortState(status, cause),
        matchCount: sum(played, server => server.matchCount),
        measured: sum(played, server => server.measuredCount),
        affected: sum(played, server => server.troubledCount),
        ping: gamePing(played),
        last: lastProblem(all),
      },
    ]
  })
}
