import * as m from '@/paraglide/messages'
import type { FeltLagReview, LagFinding, Severity } from '@/types/backend'
import {
  clearedSentence,
  operatorsOf,
  troublePlace,
  type Answer,
  type AnswerStep,
} from '@/lib/answer'
import { formatClock } from '@/lib/format'

export type LagLine = { key: string; name: string; status: Severity; text: string }

export type LagAnswer = { title: string; body: string; lines: LagLine[] }

function noticed({ trace }: LagFinding): boolean {
  return trace === 'loss' || trace === 'spike'
}

export function wasSeen({ game, home, network, incident }: FeltLagReview): boolean {
  return incident != null || [game, home, network].some(noticed)
}

export function networkName(steps: AnswerStep[]): string | null {
  const names = steps.filter(({ zone }) => zone === 'isp' || zone === 'transit')
  return names.length > 0 ? names.map(({ name }) => name).join(', ') : null
}

function lineOf(key: string, name: string, finding: LagFinding, worst: Severity): LagLine {
  const time = finding.at ? formatClock(finding.at) : ''
  switch (finding.trace) {
    case 'loss':
      return { key, name, status: worst, text: m.felt_lag_line_loss({ time }) }
    case 'spike':
      return { key, name, status: worst, text: m.felt_lag_line_spike({ time }) }
    case 'clear':
      return { key, name, status: 'ok', text: m.felt_lag_line_clear() }
    case 'unmeasured':
      return { key, name, status: 'unmeasured', text: m.felt_lag_line_unmeasured() }
  }
}

function originOf({ game, home, network, incident }: FeltLagReview, operator: string): string {
  const zone = incident?.zone ?? null
  const operators = operatorsOf(zone, incident?.operator ?? null)
  const where = troublePlace(zone, operators)
  if (where) {
    return [`${m.plain_title_was({ where })}.`, clearedSentence(zone, operators)]
      .filter(Boolean)
      .join(' ')
  }
  if (noticed(home)) return m.felt_lag_home_body()
  if (home.trace !== 'clear') return m.plain_lead_unlocated()
  if (noticed(network)) return m.felt_lag_network_body()
  return noticed(game) && network.trace === 'clear'
    ? m.felt_lag_game_body({ network: operator })
    : m.plain_lead_unlocated()
}

export function lagAnswer(
  review: FeltLagReview,
  { game, network }: { game: string; network: string | null }
): LagAnswer {
  const time = formatClock(review.feltAt)
  const { incident } = review
  const worst = incident?.status ?? 'watch'
  const lines = [
    lineOf('home', m.felt_lag_line_box(), review.home, worst),
    lineOf('network', network ?? m.plain_isp_label(), review.network, worst),
    lineOf('game', game, review.game, worst),
  ]
  const seen = wasSeen(review)

  if (!seen && lines.every(line => line.status === 'unmeasured')) {
    return {
      title: m.felt_lag_unmeasured_title({ time }),
      body: m.felt_lag_unmeasured_body(),
      lines: [],
    }
  }
  return {
    title: seen ? m.felt_lag_seen_title({ time }) : m.felt_lag_unseen_title({ time }),
    body: seen ? originOf(review, network ?? m.plain_isp()) : m.felt_lag_unseen_body(),
    lines,
  }
}

export function withFeltLags(answer: Answer, reviews: FeltLagReview[]): Answer {
  if (answer.status !== 'ok' || reviews.length === 0) return answer
  const seen = reviews.filter(wasSeen)
  const told = seen.length > 0 ? seen : reviews
  const time = formatClock(told[0].feltAt)
  const count = String(told.length)
  const title =
    seen.length > 0
      ? told.length === 1
        ? m.felt_lag_title_seen_one({ time })
        : m.felt_lag_title_seen_other({ count })
      : told.length === 1
        ? m.felt_lag_title_unseen_one({ time })
        : m.felt_lag_title_unseen_other({ count })
  return {
    ...answer,
    title,
    lead: [seen.length > 0 ? m.felt_lag_lead_seen() : m.felt_lag_lead_unseen()],
  }
}
