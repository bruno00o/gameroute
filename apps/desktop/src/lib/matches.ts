import type { MatchReason } from '@gameroute/shared'
import * as m from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import type {
  FaultZone,
  FlowOperator,
  MatchIncident,
  MeasuredFlow,
  OperatorRoute,
  RouteZone,
  SessionMatch,
  Severity,
  SeverityThresholds,
  TraceMeasure,
  TracerouteWithHops,
} from '@/types/backend'
import { formatClock, formatDuration, formatElapsed, formatMs, formatPercent } from '@/lib/format'
import { shortOperatorName } from '@/lib/operators'
import { formatRouteMs, segmentAt, segmentName, zoneLabel } from '@/lib/route'

const RIOT_ASN = 6507
const MISSING = '—'
const REGION_PINGS_SHOWN = 3
const ZONES: RouteZone[] = ['home', 'isp', 'transit', 'service']

const RANK: Record<Severity, number> = {
  unmeasured: -1,
  ok: 0,
  watch: 1,
  degraded: 2,
  critical: 3,
}

const severityLabels: Record<Severity, () => string> = {
  ok: m.status_ok,
  watch: m.status_watch,
  degraded: m.status_degraded,
  critical: m.status_critical,
  unmeasured: m.status_unmeasured,
}

export function severityLabel(status: Severity): string {
  return severityLabels[status]()
}

export function severityRank(status: Severity): number {
  return RANK[status]
}

export function sessionSpan(session: { startedAt: string; endedAt: string | null }): string {
  const start = formatClock(session.startedAt)
  return session.endedAt
    ? `${start} → ${formatClock(session.endedAt)}`
    : m.session_span_ongoing({ start })
}

export function isRiot(operator: FlowOperator | null | undefined): boolean {
  return operator?.asn === RIOT_ASN || shortOperatorName(operator?.name) === 'Riot Games'
}

export function flowServerName(flow: MeasuredFlow): string {
  const operator = flow.operator
  const name =
    shortOperatorName(operator?.name) ?? (operator?.asn != null ? `AS${operator.asn}` : flow.ip)
  const city = isRiot(operator) ? null : operator?.city
  return city ? `${name}, ${city}` : name
}

export function flowServerLabel(flow: MeasuredFlow): string {
  const port = flow.port > 0 ? `${flow.protocol} ${flow.port}` : flow.protocol
  return [flowServerName(flow), port].filter(Boolean).join(', ')
}

export function traceOf(
  flow: MeasuredFlow,
  traceroutes: TracerouteWithHops[]
): TracerouteWithHops | undefined {
  const id = flow.trace?.tracerouteId
  return id == null ? undefined : traceroutes.find(trace => trace.id === id)
}

export type PingMeasure = Pick<
  TraceMeasure,
  'pingMs' | 'atDestination' | 'measuredHop' | 'lossPct' | 'jitterMs' | 'usual'
>

export function matchMeasure(flow: MeasuredFlow): PingMeasure | null {
  const game = flow.game
  if (!game) {
    if (!flow.trace || flow.liveLossPct == null) return flow.trace
    return { ...flow.trace, lossPct: flow.liveLossPct }
  }
  return {
    pingMs: game.pingMs,
    atDestination: true,
    measuredHop: null,
    lossPct: game.lossPct ?? flow.liveLossPct ?? flow.trace?.lossPct ?? null,
    jitterMs: game.jitterMs ?? flow.trace?.jitterMs ?? null,
    usual: game.usual,
  }
}

export function ratedLoss(flow: MeasuredFlow): number {
  if (flow.game?.lossPct != null) return flow.game.lossPct
  return flow.liveLossPct != null ? 0 : (flow.trace?.lossPct ?? 0)
}

export function worstIncident(flow: MeasuredFlow): MatchIncident | null {
  return flow.incidents.reduce<MatchIncident | null>(
    (worst, incident) => (!worst || RANK[incident.status] > RANK[worst.status] ? incident : worst),
    null
  )
}

export function ratingIncident(flow: MeasuredFlow): MatchIncident | null {
  const incident = worstIncident(flow)
  return incident?.status === flow.status ? incident : null
}

export function incidentWhere(incident: MatchIncident): string | null {
  const operator = shortOperatorName(incident.operator)
  switch (incident.zone) {
    case 'home':
      return m.recap_where_home()
    case 'isp':
      return m.recap_where_isp()
    case 'transit':
      return operator ? m.recap_where_operator({ operator }) : m.recap_where_transit()
    case 'service':
      return m.recap_where_service()
    case 'after_isp':
      return m.recap_where_after_isp()
    case 'not_home':
      return m.recap_where_not_home()
    default:
      return null
  }
}

function incidentProblem(incident: MatchIncident): string {
  if (incident.cause === 'loss' && incident.lossPct != null) {
    return m.recap_value_loss({ value: formatLoss(incident.lossPct) })
  }
  if (incident.cause === 'jitter' && incident.jitterMs != null) {
    return m.recap_value_jitter({ value: formatMs(incident.jitterMs) })
  }
  return incident.pingMs == null
    ? severityLabel(incident.status)
    : m.recap_value_ping({ value: formatRouteMs(incident.pingMs, incident.atLeast) })
}

export function incidentLength(flow: MeasuredFlow, incident: MatchIncident): number {
  const end = Date.parse(incident.endedAt ?? flow.endedAt)
  return Math.max(1, Math.round((end - Date.parse(incident.startedAt)) / 1000))
}

function incidentDuration(flow: MeasuredFlow, incident: MatchIncident): string {
  return formatDuration(incidentLength(flow, incident))
}

export function incidentReason(flow: MeasuredFlow, incident: MatchIncident): string {
  const where = incidentWhere(incident)
  const params = {
    duration: incidentDuration(flow, incident),
    where: where ? ` ${where}` : '',
    at: formatClock(incident.startedAt),
    problem: incidentProblem(incident),
  }
  return flow.incidents.length === 1
    ? m.match_why_incident_one(params)
    : m.match_why_incident_other({ ...params, count: String(flow.incidents.length) })
}

export function regionPingsText(flow: MeasuredFlow, game: string): string | null {
  const pings = flow.regionPings?.pings.slice(0, REGION_PINGS_SHOWN) ?? []
  if (pings.length === 0) return null
  const list = pings
    .map(ping => `${ping.region} ${formatMs(ping.pingMs, { digits: 0 })}`)
    .join(', ')
  return m.match_region_pings({ game, pings: list })
}

export function formatFlowPing(trace: PingMeasure | null | undefined): string {
  if (trace?.pingMs == null) return MISSING
  return formatRouteMs(trace.pingMs, !trace.atDestination)
}

export function formatLoss(loss: number | null | undefined): string {
  if (loss == null) return MISSING
  const fraction = loss > 0 && loss < 10 && Math.round(loss * 10) % 10 !== 0
  return formatPercent(loss, { digits: fraction ? 1 : 0 })
}

function operatorAt(route: OperatorRoute | null | undefined, hop: number): string | null {
  const segment = segmentAt(route, hop)
  return segment ? (segmentName(segment) ?? zoneLabel(segment.zone)) : null
}

export function measuredUpTo(
  trace: PingMeasure | null | undefined,
  route: OperatorRoute | null | undefined
): string | null {
  if (!trace || trace.atDestination || trace.measuredHop == null) return null
  const hop = String(trace.measuredHop)
  const operator = operatorAt(route, trace.measuredHop)
  return operator ? m.measured_up_to({ hop, operator }) : m.measured_up_to_hop({ hop })
}

export function measuredPoint(
  trace: PingMeasure | null | undefined,
  route: OperatorRoute | null | undefined
): string | null {
  if (!trace || trace.atDestination || trace.measuredHop == null) return null
  const hop = String(trace.measuredHop)
  const operator = operatorAt(route, trace.measuredHop)
  return operator ? m.ping_point_hop({ hop, operator }) : m.ping_point_hop_plain({ hop })
}

export type TraceTiming =
  | { kind: 'during'; offsetSecs: number }
  | { kind: 'match'; number: number }
  | { kind: 'after' }
  | { kind: 'at'; time: string }

type Span = { startedAt: string; endedAt: string }

export function traceTiming(
  flow: MeasuredFlow,
  matches: SessionMatch[],
  sessionEndedAt: string | null
): TraceTiming | null {
  const trace = flow.trace
  if (!trace) return null
  const at = Date.parse(trace.startedAt)
  const covers = (span: Span) => at >= Date.parse(span.startedAt) && at <= Date.parse(span.endedAt)

  if (covers(flow)) return { kind: 'during', offsetSecs: trace.offsetSecs }
  const other = matches.find(covers)
  if (other) return { kind: 'match', number: other.number }
  if (sessionEndedAt && at > Date.parse(sessionEndedAt)) return { kind: 'after' }
  return { kind: 'at', time: trace.startedAt }
}

export function traceTimingText(timing: TraceTiming): string {
  switch (timing.kind) {
    case 'during':
      return m.trace_at({ offset: formatElapsed(timing.offsetSecs) })
    case 'match':
      return m.trace_of_match({ number: String(timing.number) })
    case 'after':
      return m.trace_after_session()
    case 'at':
      return m.trace_at_time({ time: formatClock(timing.time) })
  }
}

export function traceSource(timing: TraceTiming): string {
  switch (timing.kind) {
    case 'during':
      return m.match_source_during({ offset: formatElapsed(timing.offsetSecs) })
    case 'match':
      return m.match_source_match({ number: String(timing.number) })
    case 'after':
      return m.match_source_after()
    case 'at':
      return m.match_source_time({ time: formatClock(timing.time) })
  }
}

export function matchOfPeriod(matches: SessionMatch[], periodId: number): SessionMatch | undefined {
  return (
    matches.find(match => match.periodId === periodId) ??
    matches.find(match => match.voice?.periodId === periodId)
  )
}

const LEVELS = ['watch', 'degraded', 'critical'] as const

type ThresholdLevel = (typeof LEVELS)[number]

export function measuresNote(flows: MeasuredFlow[], detailed: boolean): string {
  if (flows.some(flow => flow.liveLossPct != null)) {
    return detailed ? m.matches_note_live() : m.matches_note_simple_live()
  }
  return detailed ? m.matches_note() : m.matches_note_simple()
}

export function pingSourceNote(
  flow: MeasuredFlow,
  route: OperatorRoute | null | undefined
): string | null {
  return flow.game ? m.ping_by_game() : measuredPoint(flow.trace, route)
}

export function usualPing(trace: PingMeasure | null | undefined): number | null {
  return trace?.usual?.medianMs ?? null
}

export function formatUsualPing(trace: PingMeasure): string | null {
  const usual = usualPing(trace)
  return usual == null ? null : formatRouteMs(usual, !trace.atDestination)
}

export function thresholdRules(
  thresholds: SeverityThresholds,
  { usual, live }: { usual: number | null; live: boolean }
): { level: ThresholdLevel; rule: string }[] {
  return LEVELS.map(level => {
    const { lossPct, rttMs, overBaselineMs, jitterMs } = thresholds[level]
    const loss = formatLoss(lossPct)
    const rule =
      usual == null
        ? m.match_why_rule({ loss, ping: formatRouteMs(rttMs) })
        : m.match_why_rule_usual({ loss, over: formatRouteMs(overBaselineMs) })
    return {
      level,
      rule: live
        ? m.match_why_rule_jitter({ rule, jitter: formatMs(jitterMs, { digits: 0 }) })
        : rule,
    }
  })
}

export function matchReason(
  flow: MeasuredFlow,
  thresholds?: SeverityThresholds | null
): MatchReason | null {
  const trace = matchMeasure(flow)
  if (flow.status === 'unmeasured' || flow.status === 'ok' || trace?.pingMs == null) return null
  const incident = ratingIncident(flow)
  if (incident) return incident.cause === 'loss' ? 'loss' : null
  const threshold = thresholds?.[flow.status]
  if (!threshold) return null
  if (ratedLoss(flow) >= threshold.lossPct) return 'loss'
  const usual = usualPing(trace)
  if (usual != null && trace.pingMs - usual >= threshold.overBaselineMs) return 'ping_over_usual'
  if (usual == null && trace.pingMs >= threshold.rttMs) return 'ping_high'
  return null
}

export function statusReason(flow: MeasuredFlow, thresholds?: SeverityThresholds | null): string {
  const incident = ratingIncident(flow)
  if (incident) return incidentReason(flow, incident)
  const trace = matchMeasure(flow)
  if (flow.status === 'unmeasured' || trace?.pingMs == null) return m.match_why_unmeasured()
  const ping = formatFlowPing(trace)
  const loss = formatLoss(trace.lossPct ?? 0)
  if (flow.status === 'ok') {
    return flow.liveLossPct == null
      ? m.match_why_ok({ ping, loss })
      : m.match_why_ok_live({ ping, loss })
  }
  const threshold = thresholds?.[flow.status]
  switch (matchReason(flow, thresholds)) {
    case 'loss':
      return m.match_why_loss({ loss, threshold: formatLoss(threshold!.lossPct) })
    case 'ping_over_usual':
      return m.match_why_ping_usual({
        ping,
        usual: formatUsualPing(trace)!,
        threshold: formatRouteMs(threshold!.overBaselineMs),
      })
    case 'ping_high':
      return m.match_why_ping({ ping, threshold: formatRouteMs(threshold!.rttMs) })
    default:
      return severityLabel(flow.status)
  }
}

function latencyLevel(trace: PingMeasure, thresholds: SeverityThresholds): number {
  const usual = usualPing(trace)
  return usual != null && trace.pingMs != null
    ? thresholdLevel(
        trace.pingMs - usual,
        LEVELS.map(level => thresholds[level].overBaselineMs)
      )
    : thresholdLevel(
        trace.pingMs,
        LEVELS.map(level => thresholds[level].rttMs)
      )
}

export function flowProvenance(
  flow: MeasuredFlow,
  matches: SessionMatch[],
  traceroutes: TracerouteWithHops[],
  sessionEndedAt: string | null,
  { withOffset = false }: { withOffset?: boolean } = {}
): string[] {
  if (flow.game) return [m.ping_by_game()]
  if (flow.trace?.pingMs == null) return []
  const timing = traceTiming(flow, matches, sessionEndedAt)
  const upTo = measuredUpTo(flow.trace, traceOf(flow, traceroutes)?.route)
  const when = timing && (timing.kind !== 'during' || withOffset) ? traceTimingText(timing) : null
  return present([upTo, when])
}

export function present(items: (string | null | undefined)[]): string[] {
  return items.filter((item): item is string => item != null)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function thresholdLevel(value: number | null | undefined, steps: number[]): number {
  if (value == null) return 0
  return steps.reduce((level, step, i) => (value >= step ? i + 1 : level), 0)
}

function listNumbers(numbers: number[]): string {
  return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(numbers.map(String))
}

function during(matches: SessionMatch[]): string {
  const numbers = matches.map(match => match.number)
  return numbers.length === 1
    ? m.verdict_during_one({ number: String(numbers[0]) })
    : m.verdict_during_other({ numbers: listNumbers(numbers) })
}

export type VerdictZone = {
  status: Severity | null
  name: string
  operator: string | null
  note: string
}

export type SessionVerdict = {
  status: Severity
  title: string
  sentences: string[]
  scope: string
  zone: RouteZone | null
  zones: Record<RouteZone, VerdictZone> | null
  reference: SessionMatch | null
}

export function zoneOperator(zone: RouteZone, route: OperatorRoute): string | null {
  const names = route.segments
    .filter(segment => segment.zone === zone)
    .map(segmentName)
    .filter((name): name is string => name != null)
  if (zone === 'service' && names.length === 0) {
    const destination = shortOperatorName(route.destinationName)
    if (destination) names.push(destination)
  }
  const unique = [...new Set(names)]
  return unique.length ? unique.join(', ') : null
}

function verdictZones(
  route: OperatorRoute,
  guilty: RouteZone | null,
  loss: string | null,
  guiltyStatus?: Severity
): Record<RouteZone, VerdictZone> {
  const guiltyIndex = guilty ? ZONES.indexOf(guilty) : -1

  const zoneView = (zone: RouteZone, index: number): Pick<VerdictZone, 'status' | 'note'> => {
    const segments = route.segments.filter(segment => segment.zone === zone)
    if (guilty === 'home' && zone !== 'home') {
      return { status: 'unmeasured', note: m.verdict_zone_masked() }
    }
    const status =
      segments.find(segment => segment.status && segment.status !== 'ok')?.status ??
      (zone === guilty ? guiltyStatus : undefined)
    if (status) {
      return {
        status,
        note: loss && zone === guilty ? m.verdict_zone_loss({ loss }) : severityLabel(status),
      }
    }
    if (zone === 'service' && route.destinationSilent) {
      return { status: 'unmeasured', note: m.hop_silent() }
    }
    if (segments.length === 0) {
      return {
        status: null,
        note: zone === 'transit' ? m.verdict_zone_no_transit() : m.verdict_zone_none(),
      }
    }
    if (segments.every(segment => segment.firstHop > route.lastRespondingHop)) {
      return { status: 'unmeasured', note: severityLabel('unmeasured') }
    }
    if (loss && guiltyIndex >= 0 && index > guiltyIndex) {
      return { status: null, note: m.verdict_zone_carries() }
    }
    return { status: 'ok', note: severityLabel('ok') }
  }

  return Object.fromEntries(
    ZONES.map((zone, index) => [
      zone,
      { name: zoneLabel(zone), operator: zoneOperator(zone, route), ...zoneView(zone, index) },
    ])
  ) as Record<RouteZone, VerdictZone>
}

function silentSentence(match: SessionMatch, route: OperatorRoute | null | undefined) {
  const trace = matchMeasure(match)
  if (!trace || trace.atDestination || trace.measuredHop == null) return null
  const hop = String(trace.measuredHop)
  const operator = operatorAt(route, trace.measuredHop)
  return operator ? m.verdict_silent({ hop, operator }) : m.verdict_silent_hop({ hop })
}

function unmeasuredSentence(count: number, ongoing: boolean) {
  if (count === 0) return null
  const params = { count: String(count) }
  if (ongoing) {
    return count === 1 ? m.verdict_some_pending_one(params) : m.verdict_some_pending_other(params)
  }
  return count === 1
    ? m.verdict_some_unmeasured_one(params)
    : m.verdict_some_unmeasured_other(params)
}

export function unmeasuredTitle(matches: SessionMatch[], ongoing: boolean) {
  const number = String(matches[0].number)
  const count = String(matches.length)
  if (ongoing) {
    return matches.length === 1
      ? m.verdict_title_pending_one({ number })
      : m.verdict_title_pending_other({ count })
  }
  return matches.length === 1
    ? m.verdict_title_unmeasured_one({ number })
    : m.verdict_title_unmeasured_other({ count })
}

const onsetSentences: Record<RouteZone, (params: { hop: string }) => string> = {
  home: m.verdict_onset_home,
  isp: m.verdict_onset_isp,
  transit: m.verdict_onset_transit,
  service: m.verdict_onset_service,
}

export function faultAdvice(zone: FaultZone | null): string | null {
  switch (zone) {
    case 'home':
      return m.verdict_advice_home()
    case 'isp':
    case 'not_home':
      return m.verdict_advice_isp()
    case 'transit':
    case 'after_isp':
      return m.verdict_advice_transit()
    case 'service':
      return m.verdict_advice_service()
    default:
      return null
  }
}

export function isLossCause(
  flow: MeasuredFlow,
  trace: PingMeasure,
  thresholds?: SeverityThresholds | null
): boolean {
  const loss = ratedLoss(flow)
  if (loss <= 0) return false
  if (!thresholds) return true
  const steps = LEVELS.map(level => thresholds[level].lossPct)
  return thresholdLevel(loss, steps) >= latencyLevel(trace, thresholds)
}

export function lossOrigin(route: OperatorRoute | null | undefined): {
  zone: RouteZone | null
  where: string | null
} {
  const onset = route?.segments.find(segment => segment.status && segment.status !== 'ok')
  if (!onset) return { zone: null, where: null }
  const operator = segmentName(onset)
  if (onset.zone === 'home') return { zone: 'home', where: m.verdict_where_home() }
  return { zone: onset.zone, where: operator ? m.verdict_where_operator({ operator }) : null }
}

function largestShare(route: OperatorRoute | null | undefined): string | null {
  const largest = route?.segments.reduce<OperatorRoute['segments'][number] | null>(
    (best, segment) => (!best || segment.addedMs > best.addedMs ? segment : best),
    null
  )
  if (!largest) return null
  return m.verdict_ping_largest({
    operator: segmentName(largest) ?? zoneLabel(largest.zone),
    ms: formatRouteMs(largest.addedMs),
  })
}

function mostTraced(matches: SessionMatch[]): SessionMatch {
  const key = (match: SessionMatch) => match.trace?.tracerouteId ?? -match.periodId
  const counts = new Map<number, number>()
  for (const match of matches) {
    counts.set(key(match), (counts.get(key(match)) ?? 0) + 1)
  }
  return matches.reduce((best, match) =>
    counts.get(key(match))! > counts.get(key(best))! ? match : best
  )
}

export function routeZone(zone: FaultZone | null): RouteZone | null {
  return ZONES.find(item => item === zone) ?? null
}

function incidentTitle(incident: MatchIncident, when: string): string {
  if (incident.cause === 'loss' && incident.lossPct != null) {
    const loss = formatLoss(incident.lossPct)
    const where = incidentWhere(incident)
    return where
      ? m.verdict_title_loss({ loss, where, during: when })
      : m.verdict_title_loss_plain({ loss, during: when })
  }
  if (incident.cause === 'jitter' && incident.jitterMs != null) {
    return m.verdict_title_jitter({ jitter: formatMs(incident.jitterMs), during: when })
  }
  if (incident.pingMs == null) return severityLabel(incident.status)
  return m.verdict_title_ping({
    ping: formatRouteMs(incident.pingMs, incident.atLeast),
    during: when,
  })
}

export function sessionVerdict(
  matches: SessionMatch[],
  traceroutes: TracerouteWithHops[],
  thresholds?: SeverityThresholds | null,
  ongoing = false
): SessionVerdict | null {
  if (matches.length === 0) return null

  const measured = matches.filter(match => matchMeasure(match)?.pingMs != null)
  const scope = m.verdict_scope({
    measured: String(measured.length),
    total: String(matches.length),
  })

  if (measured.length === 0) {
    return {
      status: 'unmeasured',
      title: unmeasuredTitle(matches, ongoing),
      sentences: [ongoing ? m.verdict_pending_body() : m.verdict_unmeasured_body()],
      scope,
      zone: null,
      zones: null,
      reference: null,
    }
  }

  const worst = Math.max(...measured.map(match => RANK[match.status]))
  const unmeasured = unmeasuredSentence(matches.length - measured.length, ongoing)

  if (worst <= 0) {
    const reference = mostTraced(measured)
    const route = traceOf(reference, traceroutes)?.route
    const ping = formatRouteMs(
      median(measured.map(match => matchMeasure(match)!.pingMs!)),
      measured.some(match => !matchMeasure(match)!.atDestination)
    )
    const maxLoss = Math.max(...measured.map(match => matchMeasure(match)!.lossPct ?? 0))
    return {
      status: 'ok',
      title:
        maxLoss > 0
          ? m.verdict_title_ok_loss({ ping, loss: formatLoss(maxLoss) })
          : m.verdict_title_ok({ ping }),
      sentences: present([
        measured.length > 1 ? m.verdict_median({ count: String(measured.length) }) : null,
        silentSentence(reference, route),
        unmeasured,
      ]),
      scope,
      zone: null,
      zones: route ? verdictZones(route, null, null) : null,
      reference,
    }
  }

  const affected = measured.filter(match => RANK[match.status] === worst)
  const reference = affected[0]
  const trace = matchMeasure(reference)!
  const route = traceOf(reference, traceroutes)?.route
  const incident = ratingIncident(reference)
  if (incident) {
    const zone = routeZone(incident.zone)
    const loss = incident.cause === 'loss' ? formatLoss(incident.lossPct) : null
    return {
      status: reference.status,
      title: incidentTitle(incident, during(affected)),
      sentences: present([
        `${incidentReason(reference, incident)}.`,
        loss ? faultAdvice(zone) : null,
        unmeasured,
      ]),
      scope,
      zone,
      zones: route ? verdictZones(route, zone, loss, incident.status) : null,
      reference,
    }
  }

  const status = reference.status
  const when = during(affected)

  if (isLossCause(reference, trace, thresholds)) {
    const loss = formatLoss(ratedLoss(reference))
    const { zone, where } = lossOrigin(route)
    return {
      status,
      title: where
        ? m.verdict_title_loss({ loss, where, during: when })
        : m.verdict_title_loss_plain({ loss, during: when }),
      sentences: present([
        zone && route ? onsetSentences[zone]({ hop: String(route.lastRespondingHop) }) : null,
        faultAdvice(zone),
        unmeasured,
      ]),
      scope,
      zone,
      zones: route ? verdictZones(route, zone, loss) : null,
      reference,
    }
  }

  return {
    status,
    title: m.verdict_title_ping({ ping: formatFlowPing(trace), during: when }),
    sentences: present([largestShare(route), silentSentence(reference, route), unmeasured]),
    scope,
    zone: null,
    zones: route ? verdictZones(route, null, null) : null,
    reference,
  }
}

export type MatchVerdict = Pick<
  SessionVerdict,
  'status' | 'title' | 'sentences' | 'zone' | 'zones'
> & { advice: string | null }

function measuredTitle(match: SessionMatch, measure: PingMeasure): string {
  const ping = formatFlowPing(measure)
  const upTo = match.game
    ? m.recap_title_game({ ping })
    : measure.atDestination || measure.measuredHop == null
      ? m.recap_title_server({ ping })
      : m.recap_title_floor({ ping, hop: String(measure.measuredHop) })
  const loss =
    measure.lossPct == null
      ? null
      : measure.lossPct > 0
        ? m.recap_title_loss({ loss: formatLoss(measure.lossPct) })
        : m.match_verdict_no_loss()
  const incidents = match.liveLossPct == null ? null : m.recap_title_no_incident()
  return present([upTo, loss, incidents]).join(', ')
}

function incidentPlace(match: SessionMatch, incident: MatchIncident): string {
  const place = incident.cause === 'loss' ? null : incidentWhere(incident)
  const start = Date.parse(incident.startedAt) - Date.parse(match.startedAt)
  const params = {
    where: place ? `, ${place}` : '',
    offset: formatDuration(Math.max(0, Math.round(start / 1000))),
  }
  return match.incidents.length === 1
    ? m.match_verdict_incident_only(params)
    : m.match_verdict_incident_worst({ ...params, count: String(match.incidents.length) })
}

export function matchVerdict(
  match: SessionMatch,
  traceroutes: TracerouteWithHops[],
  thresholds?: SeverityThresholds | null,
  ongoing = false
): MatchVerdict {
  const { status } = match
  const nowhere = { zone: null, zones: null, advice: null }
  const measure = matchMeasure(match)
  const route = traceOf(match, traceroutes)?.route
  const incident = ratingIncident(match)

  if (incident) {
    const zone = routeZone(incident.zone)
    const loss = incident.cause === 'loss' ? formatLoss(incident.lossPct) : null
    return {
      status,
      title: incidentTitle(
        incident,
        m.verdict_during_secs({ duration: incidentDuration(match, incident) })
      ),
      sentences: present([
        incidentPlace(match, incident),
        incidentWhere(incident) ? null : m.match_verdict_unlocated(),
      ]),
      advice: faultAdvice(incident.zone),
      zone,
      zones: zone && route ? verdictZones(route, zone, loss, incident.status) : null,
    }
  }

  if (status === 'unmeasured' || measure?.pingMs == null) {
    return {
      ...nowhere,
      status: 'unmeasured',
      title: unmeasuredTitle([match], ongoing),
      sentences: [ongoing ? m.verdict_pending_body() : m.verdict_unmeasured_body()],
    }
  }

  const usual = formatUsualPing(measure)

  if (status === 'ok') {
    return {
      ...nowhere,
      status,
      title: measuredTitle(match, measure),
      sentences: present([usual && m.match_verdict_usual({ usual }), silentSentence(match, route)]),
    }
  }

  if (isLossCause(match, measure, thresholds)) {
    const loss = formatLoss(ratedLoss(match))
    const { zone, where } = lossOrigin(route)
    return {
      status,
      title: m.match_verdict_loss({ loss, where: where ? ` ${where}` : '' }),
      sentences: present([
        zone && route ? onsetSentences[zone]({ hop: String(route.lastRespondingHop) }) : null,
      ]),
      advice: faultAdvice(zone),
      zone,
      zones: zone && route ? verdictZones(route, zone, loss) : null,
    }
  }

  const ping = formatFlowPing(measure)
  return {
    ...nowhere,
    status,
    title: usual ? m.home_incident_ping_usual({ ping, usual }) : m.home_incident_ping({ ping }),
    sentences: present([largestShare(route), silentSentence(match, route)]),
  }
}
