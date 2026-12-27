import * as m from '@/paraglide/messages'
import type {
  IncidentCause,
  LiveReading,
  LiveStatus,
  RouteZone,
  Severity,
  ZoneEvidence,
} from '@/types/backend'
import {
  clearedSentence,
  connectionState,
  faultAnswer,
  faultPlace,
  isSevere,
  namesFault,
  plainDuration,
  shortState,
  silentNote,
  stepIdentity,
  type Answer,
  type AnswerStep,
  type Operators,
} from '@/lib/answer'
import { formatClock, formatMs } from '@/lib/format'
import { parseTime, readingOperator } from '@/lib/live'
import { formatLoss, present } from '@/lib/matches'
import { shortOperatorName } from '@/lib/operators'

const ZONES: RouteZone[] = ['home', 'isp', 'transit', 'service']
const AS_USUAL_MS = 10
const MEASURING_PATIENCE_MS = 60_000

export type LivePing = { label: string; value: string; note: string | null }

export type LiveAnswer = Answer & { ping: LivePing | null }

function evidenceOf(status: LiveStatus, zone: RouteZone): ZoneEvidence | undefined {
  return status.zones.find(evidence => evidence.zone === zone)
}

export function liveOperators(status: LiveStatus): Operators {
  const { fault } = status
  const named = shortOperatorName(fault?.operator)
  return {
    isp:
      shortOperatorName(evidenceOf(status, 'isp')?.operator) ??
      (fault?.zone === 'isp' ? named : null),
    relay:
      (fault?.zone === 'transit' ? named : null) ??
      shortOperatorName(evidenceOf(status, 'transit')?.operator),
  }
}

export function sinceText(status: LiveStatus): string | null {
  const since = parseTime(status.statusSince)
  const now = parseTime(status.updatedAt)
  if (since == null || now == null) return null
  return plainDuration(Math.max(1, Math.round((now - since) / 1000)))
}

export function isStuck({ stateSince, updatedAt }: LiveStatus): boolean {
  const since = parseTime(stateSince)
  const now = parseTime(updatedAt)
  return since != null && now != null && now - since >= MEASURING_PATIENCE_MS
}

function troubleSentence(cause: IncidentCause | null, duration: string | null): string | null {
  switch (cause) {
    case 'loss':
      return duration ? m.plain_now_loss({ duration }) : m.plain_now_what_loss()
    case 'jitter':
      return duration ? m.plain_now_jitter({ duration }) : m.plain_now_what_jitter()
    case 'latency':
      return duration ? m.plain_now_ping({ duration }) : m.plain_now_what_ping()
    default:
      return null
  }
}

function faultNote(status: LiveStatus, evidence: ZoneEvidence, cause: IncidentCause | null) {
  const reading = status.points.find(point => point.point === evidence.point)
  const loss = cause === 'loss' ? (reading?.lossPct ?? reading?.lossFloorPct) : null
  return present([
    status.statusSince && m.plain_note_since({ from: formatClock(status.statusSince) }),
    loss ? m.plain_note_loss({ loss: formatLoss(loss) }) : null,
  ]).join(' ')
}

function liveSteps(status: LiveStatus, cause: IncidentCause | null): AnswerStep[] {
  const byGame = status.points.some(point => point.point === 'game' && point.fresh)

  return ZONES.flatMap<AnswerStep>(zone => {
    const evidence = evidenceOf(status, zone)
    const operator = shortOperatorName(evidence?.operator)
    const relevant = evidence && (operator || evidence.firstHop != null)
    if (zone === 'transit' && !relevant && evidence?.verdict !== 'fault') return []
    const step = (severity: Severity, word: string, note: string, guilty = false) => [
      { zone, ...stepIdentity(zone, operator), status: severity, word, note, guilty },
    ]
    const unmeasured = (note: string) => step('unmeasured', m.plain_word_unmeasured(), note)

    switch (evidence?.verdict) {
      case 'clear':
        return step('ok', m.plain_word_ok(), m.plain_note_ok())
      case 'fault':
        return step(
          evidence.status,
          shortState(evidence.status, cause),
          faultNote(status, evidence, cause),
          true
        )
      case 'suspect':
        return step('unmeasured', m.plain_word_maybe(), m.plain_note_maybe())
      case 'masked':
        return unmeasured(m.plain_note_hidden())
      default:
        if (zone === 'service' && byGame && status.status === 'ok') {
          return step('ok', m.plain_word_ok(), m.plain_note_by_game())
        }
        return unmeasured(
          evidence?.silent && zone === 'service' ? silentNote(operator) : m.plain_note_unmeasured()
        )
    }
  })
}

export function livePing(reading: LiveReading | null): LivePing | null {
  if (reading?.medianMs == null) return null
  const operator = readingOperator(reading)
  const usual = reading.usual.medianMs
  return {
    label: !reading.atLeast
      ? m.plain_ping()
      : operator
        ? m.plain_ping_up_to({ operator })
        : m.plain_ping_at_least(),
    value: formatMs(reading.medianMs, { digits: 0 }),
    note:
      usual == null
        ? null
        : Math.abs(reading.medianMs - usual) < AS_USUAL_MS
          ? m.plain_ping_as_usual()
          : m.plain_ping_usual({ usual: formatMs(usual, { digits: 0 }) }),
  }
}

function earlierSentence(incidents: number): string {
  if (incidents === 0) return m.plain_now_ok()
  const params = { count: String(incidents) }
  return incidents === 1 ? m.plain_now_ok_earlier_one(params) : m.plain_now_ok_earlier_other(params)
}

export function liveAnswer(status: LiveStatus, incidents: number): LiveAnswer | null {
  if (status.state === 'frozen' || status.state === 'waiting') return null
  const { primary } = status
  const nothing = { advice: null, report: null }

  if (status.state === 'measuring' || !primary || status.status === 'unmeasured') {
    const stuck = isStuck(status)
    return {
      ...nothing,
      status: 'unmeasured',
      title: stuck ? m.plain_stuck_title() : m.plain_measuring_title(),
      lead: [stuck ? m.plain_stuck_body() : m.plain_measuring_body()],
      steps: [],
      ping: livePing(primary),
    }
  }

  const cause = status.cause ?? primary.cause
  const steps = liveSteps(status, cause)
  const ping = livePing(primary)

  if (status.status === 'ok') {
    return {
      ...nothing,
      status: 'ok',
      title: m.plain_title_ok_now(),
      lead: [earlierSentence(incidents)],
      steps,
      ping,
    }
  }

  const zone = status.fault?.zone ?? null
  const operators = liveOperators(status)
  const fault = { status: status.status, zone, operators }
  const where = faultPlace(fault)
  const duration = sinceText(status)
  const named = where != null && namesFault(fault)
  const state = connectionState(status.status, cause)
  const title = named
    ? m.plain_title_is({ where })
    : !duration
      ? present([state, where]).join(', ')
      : where
        ? m.plain_title_since_where({ state, duration, where })
        : m.plain_title_since({ state, duration })

  return {
    status: status.status,
    title,
    lead: present([
      troubleSentence(cause, named ? duration : null),
      where ? clearedSentence(zone, operators) : m.plain_lead_unlocated_now(),
    ]),
    steps,
    advice:
      zone === 'home'
        ? faultAnswer(fault).advice
        : where && isSevere(status.status)
          ? m.plain_advice_now()
          : null,
    report: null,
    ping,
  }
}
