import * as m from '@/paraglide/messages'
import type { LiveStatus, Severity } from '@/types/backend'
import { faultPlace, isTrouble, plainDuration, shortState } from '@/lib/answer'
import { formatMs } from '@/lib/format'
import { isStuck, liveOperators, sinceText } from '@/lib/live-answer'
import { isAwayFromHome } from '@/lib/live-verdict'
import { secondsSince } from '@/lib/mini'

export type MiniAnswer = {
  status: Severity | null
  title: string
  short: string
  text: string
  ping: string | null
}

function calm(title: string, text: string): MiniAnswer {
  return { status: null, title, short: title, text, ping: null }
}

export function miniAnswer(status: LiveStatus | null, now: number): MiniAnswer {
  if (!status) return calm(m.mini_no_match(), m.plain_mini_idle())
  if (status.state === 'waiting') return calm(m.mini_waiting(), m.plain_mini_waiting())
  if (status.state === 'frozen') {
    const seconds = secondsSince(status.lastSampleAt ?? status.stateSince, now) ?? 0
    return calm(
      m.plain_mini_frozen(),
      status.frozenReason === 'capture_service'
        ? m.mini_frozen_service()
        : m.plain_mini_frozen_body({ duration: plainDuration(seconds) })
    )
  }

  const { primary } = status
  if (status.state === 'measuring' || !primary || status.status === 'unmeasured') {
    return isStuck(status)
      ? calm(m.plain_stuck_title(), m.plain_stuck_body())
      : calm(m.plain_measuring_title(), m.plain_measuring_body())
  }

  const ping =
    primary.medianMs == null
      ? null
      : formatMs(primary.medianMs, { digits: 0, atLeast: primary.atLeast })
  const duration = sinceText(status)

  if (!isTrouble(status.status)) {
    const title = m.plain_ok()
    return {
      status: status.status,
      title,
      short: title,
      text: duration ? m.plain_mini_ok({ duration }) : m.plain_mini_ok_start(),
      ping,
    }
  }

  const title = shortState(status.status, status.cause ?? primary.cause)
  const zone = status.fault?.zone ?? null
  const operators = liveOperators(status)
  const where = faultPlace({ zone, operators })
  const named = zone === 'isp' ? operators.isp : zone === 'transit' ? operators.relay : null
  const since = !duration
    ? null
    : where
      ? m.plain_mini_since_where({ duration, where })
      : m.plain_mini_since({ duration })
  return {
    status: status.status,
    title,
    short: named ? `${title}, ${named}` : title,
    text: [since, isAwayFromHome(zone) ? m.plain_mini_box_ok() : null].filter(Boolean).join(' '),
    ping,
  }
}
