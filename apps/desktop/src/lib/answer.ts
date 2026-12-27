import * as m from '@/paraglide/messages'
import type {
  FaultZone,
  IncidentCause,
  MatchIncident,
  OperatorRoute,
  RouteZone,
  SessionMatch,
  Severity,
  SeverityThresholds,
  TracerouteWithHops,
} from '@/types/backend'
import { formatClock, formatDuration, formatMs } from '@/lib/format'
import {
  formatLoss,
  incidentLength,
  isLossCause,
  lossOrigin,
  matchMeasure,
  present,
  ratedLoss,
  ratingIncident,
  routeZone,
  severityLabel,
  severityRank,
  traceOf,
  unmeasuredTitle,
  usualPing,
  zoneOperator,
} from '@/lib/matches'
import { shortOperatorName } from '@/lib/operators'

const ZONES: RouteZone[] = ['home', 'isp', 'transit', 'service']
const AS_USUAL_MS = 10
const NBSP = '\u00a0'

const SUSPECTS: Partial<Record<FaultZone, RouteZone[]>> = {
  after_isp: ['transit', 'service'],
  not_home: ['isp', 'transit', 'service'],
}

export type Operators = { isp: string | null; relay: string | null }

export type AnswerStep = {
  zone: RouteZone
  name: string
  detail: string | null
  status: Severity
  word: string
  note: string
  guilty: boolean
}

export type Answer = {
  status: Severity
  title: string
  lead: string[]
  steps: AnswerStep[]
  advice: string | null
  report: string | null
}

type FaultTitle = {
  status: Severity
  cause: IncidentCause | null
  zone: FaultZone | null
  operators: Operators
}

const pingWords: Partial<Record<Severity, () => string>> = {
  watch: m.plain_ping_watch,
  degraded: m.plain_ping_degraded,
  critical: m.plain_ping_critical,
}

const connectionWords: Record<Severity, () => string> = {
  ok: m.plain_ok,
  watch: m.plain_connection_watch,
  degraded: m.plain_connection_degraded,
  critical: m.plain_connection_critical,
  unmeasured: m.plain_unmeasured,
}

export function plainDuration(seconds: number): string {
  if (seconds < 60 || seconds >= 3600) return formatDuration(seconds)
  return `${Math.round(seconds / 60)}${NBSP}min`
}

export function isTrouble(status: Severity | null | undefined): boolean {
  return status != null && severityRank(status) > 0
}

export function isSevere(status: Severity | null | undefined): boolean {
  return status === 'degraded' || status === 'critical'
}

export function connectionState(status: Severity, cause: IncidentCause | null = null): string {
  const word = cause === 'latency' ? pingWords[status] : undefined
  return (word ?? connectionWords[status])()
}

export function shortState(status: Severity, cause: IncidentCause | null = null): string {
  if (!isTrouble(status)) return connectionWords[status]()
  return (cause === 'latency' && pingWords[status]?.()) || severityLabel(status)
}

function isLocated(zone: FaultZone | null): zone is Exclude<FaultZone, 'unlocated'> {
  return zone != null && zone !== 'unlocated'
}

function ispName(operators: Operators): string {
  return operators.isp ?? m.plain_isp()
}

export function troublePlace(zone: FaultZone | null, operators: Operators): string | null {
  switch (zone) {
    case 'home':
      return m.plain_at_home()
    case 'isp':
      return m.plain_at_operator({ operator: ispName(operators) })
    case 'transit':
      return operators.relay
        ? m.plain_at_operator({ operator: operators.relay })
        : m.plain_at_relay()
    case 'service':
      return m.plain_at_game()
    case 'after_isp':
      return m.plain_at_after({ isp: ispName(operators) })
    case 'not_home':
      return m.plain_at_not_home()
    default:
      return null
  }
}

export function operatorsOf(zone: FaultZone | null, operator: string | null): Operators {
  const name = shortOperatorName(operator)
  return { isp: zone === 'isp' ? name : null, relay: zone === 'transit' ? name : null }
}

export function faultPlace({ zone, operators }: Pick<FaultTitle, 'zone' | 'operators'>) {
  return zone === 'transit' && operators.relay
    ? m.plain_title_relay({ operator: operators.relay, isp: ispName(operators) })
    : troublePlace(zone, operators)
}

export function namesFault({ status, zone }: Pick<FaultTitle, 'status' | 'zone'>): boolean {
  return isSevere(status) && isLocated(zone)
}

function faultTitle(fault: FaultTitle, duration: string | null): string {
  const where = faultPlace(fault)
  if (where && namesFault(fault)) return m.plain_title_was({ where })
  const state = connectionState(fault.status, fault.cause)
  if (!duration) return present([state, where]).join(', ')
  return where
    ? m.plain_title_for_where({ state, duration, where })
    : m.plain_title_for({ state, duration })
}

export function clearedSentence(zone: FaultZone | null, operators: Operators): string | null {
  switch (zone) {
    case 'isp':
    case 'not_home':
      return m.plain_cleared_home()
    case 'transit':
    case 'after_isp':
    case 'service':
      return m.plain_cleared_isp({ isp: ispName(operators) })
    default:
      return null
  }
}

export function faultAnswer({
  status,
  zone,
  operators,
}: Pick<FaultTitle, 'status' | 'zone' | 'operators'>): Pick<Answer, 'advice' | 'report'> {
  if (zone === 'home') return { advice: m.verdict_advice_home(), report: null }
  if (!isSevere(status)) return { advice: null, report: null }
  const isp = ispName(operators)
  switch (zone) {
    case 'isp':
    case 'not_home':
      return { advice: m.plain_advice_isp({ isp }), report: isp }
    case 'transit':
    case 'after_isp':
      return { advice: m.plain_advice_relay({ isp }), report: isp }
    case 'service':
      return { advice: m.plain_advice_game(), report: null }
    default:
      return { advice: null, report: null }
  }
}

function plainMs(ms: number, atLeast: boolean): string {
  const value = formatMs(ms, { digits: 0 })
  return atLeast ? m.plain_at_least({ value }) : value
}

function incidentSentence(incident: MatchIncident, duration: string | null): string | null {
  switch (incident.cause) {
    case 'loss':
      return duration ? m.plain_lead_loss({ duration }) : m.plain_what_loss()
    case 'jitter':
      return duration ? m.plain_lead_jitter({ duration }) : m.plain_what_jitter()
    case 'latency': {
      if (incident.pingMs == null) return null
      const ping = plainMs(incident.pingMs, incident.atLeast)
      if (incident.usualMs == null) {
        return duration ? m.plain_lead_ping({ duration, ping }) : m.plain_what_ping({ ping })
      }
      const usual = formatMs(incident.usualMs, { digits: 0 })
      return duration
        ? m.plain_lead_ping_usual({ duration, ping, usual })
        : m.plain_what_ping_usual({ ping, usual })
    }
    default:
      return null
  }
}

function incidentNote(match: SessionMatch, incident: MatchIncident): string {
  const from = formatClock(incident.startedAt)
  const to = formatClock(incident.endedAt ?? match.endedAt)
  const when =
    from === to
      ? m.plain_note_moment({ from, duration: plainDuration(incidentLength(match, incident)) })
      : m.plain_note_range({ from, to })
  const loss = incident.cause === 'loss' && incident.lossPct ? formatLoss(incident.lossPct) : null
  return present([when, loss && m.plain_note_loss({ loss })]).join(' ')
}

export function stepIdentity(zone: RouteZone, operator: string | null) {
  switch (zone) {
    case 'home':
      return { name: m.plain_step_home(), detail: m.plain_step_home_detail() }
    case 'isp':
      return operator
        ? { name: operator, detail: m.plain_isp_label() }
        : { name: m.plain_isp_label(), detail: null }
    case 'transit':
      return { name: operator ?? m.plain_step_relay(), detail: m.plain_step_relay_detail() }
    case 'service':
      return { name: m.plain_step_game(), detail: operator }
  }
}

export function silentNote(operator: string | null): string {
  return operator ? m.plain_note_silent({ operator }) : m.plain_note_silent_plain()
}

type GuiltyStep = { zone: FaultZone | null; status: Severity; word: string; note: string }

function pathSteps(
  match: SessionMatch,
  route: OperatorRoute | null | undefined,
  fault: GuiltyStep | null
): AnswerStep[] {
  if (!route || (fault && !isLocated(fault.zone))) return []
  const guilty = fault ? routeZone(fault.zone) : null
  const suspects = (fault?.zone && SUSPECTS[fault.zone]) ?? []
  const watched = match.liveLossPct != null

  return ZONES.flatMap<AnswerStep>((zone, index) => {
    const segments = route.segments.filter(segment => segment.zone === zone)
    if (zone === 'transit' && segments.length === 0 && guilty !== 'transit') return []
    const operator = zoneOperator(zone, route)
    const step = (status: Severity, word: string, note: string, isGuilty = false) => [
      { zone, ...stepIdentity(zone, operator), status, word, note, guilty: isGuilty },
    ]
    const unmeasured = (note: string) => step('unmeasured', m.plain_word_unmeasured(), note)

    if (fault && zone === guilty) return step(fault.status, fault.word, fault.note, true)
    if (suspects.includes(zone)) {
      return step('unmeasured', m.plain_word_maybe(), m.plain_note_maybe())
    }
    if (zone === 'service' && match.game && !fault) {
      return step('ok', m.plain_word_ok(), m.plain_note_by_game())
    }
    if (zone === 'service' && route.destinationSilent) return unmeasured(silentNote(operator))
    if (guilty && index > ZONES.indexOf(guilty)) return unmeasured(m.plain_note_hidden())
    if (segments.every(segment => segment.firstHop > route.lastRespondingHop)) {
      return unmeasured(m.plain_note_unmeasured())
    }
    return step('ok', m.plain_word_ok(), watched ? m.plain_note_ok() : m.plain_note_ok_trace())
  })
}

function healthyLead(match: SessionMatch): string[] {
  const measure = matchMeasure(match)
  const usual = usualPing(measure)
  const ping = measure?.pingMs ?? null
  const asUsual = usual != null && ping != null && ping - usual < AS_USUAL_MS
  const loss = ratedLoss(match)
  const over =
    usual != null && ping != null && !asUsual
      ? m.plain_lead_ok_ping({
          ping: plainMs(ping, !measure!.atDestination),
          usual: formatMs(usual, { digits: 0 }),
        })
      : null

  if (loss > 0) return present([m.plain_lead_ok_loss({ loss: formatLoss(loss) }), over])
  if (match.liveLossPct == null) return present([m.plain_lead_ok_trace(), over])
  return asUsual ? [m.plain_lead_ok_usual()] : present([m.plain_lead_ok(), over])
}

type MatchFault = FaultTitle & { incident: MatchIncident | null }

function matchFault(
  match: SessionMatch,
  route: OperatorRoute | null | undefined,
  thresholds?: SeverityThresholds | null
): MatchFault {
  const incident = ratingIncident(match)
  const measure = matchMeasure(match)
  const byLoss = !incident && measure != null && isLossCause(match, measure, thresholds)
  const zone = incident ? incident.zone : byLoss ? lossOrigin(route).zone : null
  const named = operatorsOf(zone, incident?.operator ?? null)
  return {
    incident,
    status: match.status,
    cause: incident ? incident.cause : byLoss ? 'loss' : 'latency',
    zone,
    operators: {
      isp: (route && zoneOperator('isp', route)) ?? named.isp,
      relay: named.relay ?? (route ? zoneOperator('transit', route) : null),
    },
  }
}

export function matchAnswer(
  match: SessionMatch,
  traceroutes: TracerouteWithHops[],
  {
    thresholds,
    ongoing = false,
  }: { thresholds?: SeverityThresholds | null; ongoing?: boolean } = {}
): Answer {
  const { status } = match
  const measure = matchMeasure(match)
  const route = traceOf(match, traceroutes)?.route
  const incident = ratingIncident(match)

  if (!incident && (status === 'unmeasured' || measure?.pingMs == null)) {
    return {
      status: 'unmeasured',
      title: unmeasuredTitle([match], ongoing),
      lead: [ongoing ? m.plain_pending_body() : m.plain_unmeasured_body()],
      steps: [],
      advice: null,
      report: null,
    }
  }

  if (status === 'ok') {
    return {
      status,
      title: m.plain_title_ok(),
      lead: healthyLead(match),
      steps: pathSteps(match, route, null),
      advice: null,
      report: null,
    }
  }

  const fault = matchFault(match, route, thresholds)
  const { zone, cause, operators } = fault
  const duration = incident && plainDuration(incidentLength(match, incident))

  const happened = incident
    ? incidentSentence(incident, namesFault(fault) ? duration : null)
    : cause === 'loss'
      ? m.plain_lead_trace_loss()
      : tracePing(match)
  const count = match.incidents.length

  return {
    status,
    title: faultTitle(fault, duration),
    lead: present([
      happened,
      incident && count > 1 ? m.plain_lead_worst({ count: String(count) }) : null,
      isLocated(zone) ? clearedSentence(zone, operators) : m.plain_lead_unlocated(),
    ]),
    steps: pathSteps(match, route, {
      zone,
      status,
      word: shortState(status, cause),
      note: incident ? incidentNote(match, incident) : m.plain_lead_trace_loss(),
    }),
    ...faultAnswer(fault),
  }
}

function tracePing(match: SessionMatch): string | null {
  const measure = matchMeasure(match)
  if (measure?.pingMs == null) return null
  const ping = plainMs(measure.pingMs, !measure.atDestination)
  const usual = usualPing(measure)
  return usual == null
    ? m.plain_lead_trace_ping({ ping })
    : m.plain_lead_trace_ping_usual({ ping, usual: formatMs(usual, { digits: 0 }) })
}

export function matchState(match: SessionMatch, thresholds?: SeverityThresholds | null): string {
  return shortState(match.status, matchFault(match, null, thresholds).cause)
}

export function matchPlace(
  match: SessionMatch,
  traceroutes: TracerouteWithHops[],
  thresholds?: SeverityThresholds | null
): string | null {
  const { zone, operators } = matchFault(match, traceOf(match, traceroutes)?.route, thresholds)
  return troublePlace(zone, operators)
}

function matchCount(count: number): string {
  const params = { count: String(count) }
  return count === 1 ? m.plain_matches_one(params) : m.plain_matches_other(params)
}

function matchesHit(affected: number, count: number): string {
  const params = { affected: String(affected), count: String(count) }
  return affected === 1 ? m.plain_matches_hit_one(params) : m.plain_matches_hit_other(params)
}

export function matchesText({
  count,
  measured,
  affected = 0,
  place = null,
}: {
  count: number
  measured: number
  affected?: number
  place?: string | null
}): string {
  const missing = count - measured
  const params = { count: String(missing) }
  return present([
    affected > 0 ? matchesHit(affected, measured) : matchCount(count),
    affected > 0 ? place : null,
    measured === 0 || missing === 0
      ? null
      : missing === 1
        ? m.plain_not_measured_one(params)
        : m.plain_not_measured_other(params),
  ]).join(', ')
}

export function unmeasuredSentence(count: number): string | null {
  if (count === 0) return null
  const params = { count: String(count) }
  return count === 1
    ? m.plain_matches_unmeasured_one(params)
    : m.plain_matches_unmeasured_other(params)
}

export function sessionAnswer(
  matches: SessionMatch[],
  traceroutes: TracerouteWithHops[],
  options: { thresholds?: SeverityThresholds | null; ongoing?: boolean } = {}
): Answer | null {
  if (matches.length === 0) return null
  if (matches.length === 1) return matchAnswer(matches[0], traceroutes, options)

  const measured = matches.filter(match => match.status !== 'unmeasured')
  if (measured.length === 0) {
    return {
      status: 'unmeasured',
      title: unmeasuredTitle(matches, options.ongoing ?? false),
      lead: [options.ongoing ? m.plain_pending_body() : m.plain_unmeasured_body()],
      steps: [],
      advice: null,
      report: null,
    }
  }

  const worst = measured.reduce((best, match) =>
    severityRank(match.status) > severityRank(best.status) ? match : best
  )
  const answer = matchAnswer(worst, traceroutes, options)
  const affected = measured.filter(match => isTrouble(match.status))
  const missing = matches.length - measured.length
  const lead = present([
    m.plain_session_body(),
    options.ongoing ? null : unmeasuredSentence(missing),
  ])

  if (affected.length === 0) {
    const count = String(measured.length)
    return {
      ...answer,
      title:
        measured.length === 1
          ? m.plain_session_ok_one()
          : missing > 0
            ? m.plain_session_ok_measured({ count })
            : m.plain_session_ok_other({ count }),
      lead,
    }
  }

  const { cause } = matchFault(worst, null, options.thresholds)
  const placeOf = (match: SessionMatch) => matchPlace(match, traceroutes, options.thresholds)
  const place = placeOf(worst)
  const shared = affected.every(match => placeOf(match) === place)
  return {
    ...answer,
    title: present([
      connectionState(worst.status, cause),
      matchesHit(affected.length, measured.length),
      place && !shared ? m.plain_worst_at({ place }) : place,
    ]).join(', '),
    lead,
    ...(shared ? null : { steps: [], advice: null, report: null }),
  }
}
