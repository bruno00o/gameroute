import { describe, expect, it } from 'vitest'

import type { GameMeasure, MatchIncident, SessionMatch } from '@/types/backend'
import {
  at,
  measure,
  recapIncident,
  riotRoute,
  sessionDetail,
  sessionMatches,
  teamVoice,
  thresholds,
  trace,
  RIOT,
} from '@/test/session-fixtures'
import { sessionDiagnostic } from './diagnostic-text'
import { generateSessionExport } from './export-llm'
import {
  flowProvenance,
  flowServerLabel,
  formatFlowPing,
  formatLoss,
  matchMeasure,
  matchReason,
  matchVerdict,
  measuresNote,
  pingSourceNote,
  regionPingsText,
  sessionVerdict,
  statusReason,
  traceTiming,
} from './matches'

const NB = ' '

describe('flowServerLabel', () => {
  it('names the operator and port without a city for Riot', () => {
    expect(flowServerLabel(sessionMatches()[0])).toBe('Riot Games, UDP 7284')
  })

  it('keeps the city of a voice server', () => {
    expect(flowServerLabel(teamVoice())).toBe('Microsoft, Paris, UDP 27020')
  })

  it('falls back to the address when the operator is unknown', () => {
    expect(flowServerLabel({ ...sessionMatches()[0], operator: null })).toBe(`${RIOT}, UDP 7284`)
  })
})

describe('ping measured by the game', () => {
  const game: GameMeasure = {
    measuredAt: at(15, 45, 10),
    sampleCount: 38,
    pingMs: 13.2,
    jitterMs: 2.3,
    lossPct: 0,
    packetsLost: 0,
    usual: { medianMs: 12.4, sampleCount: 20 },
  }
  const matches = sessionMatches()
  const measured = { ...matches[0], game }

  it('replaces the lower bound of the trace in the match ping', () => {
    expect(formatFlowPing(matches[0].trace)).toBe(`≥${NB}18${NB}ms`)
    expect(formatFlowPing(matchMeasure(measured))).toBe(`13${NB}ms`)
    expect(matchMeasure(measured)).toMatchObject({ atDestination: true, jitterMs: 2.3 })
    expect(
      flowProvenance(measured, matches, [trace(11, RIOT, at(15, 45, 41), riotRoute())], null)
    ).toEqual(['measured by the game'])
  })

  it('names where the match ping comes from', () => {
    expect(pingSourceNote(measured, null)).toBe('measured by the game')
    expect(pingSourceNote(matches[0], riotRoute())).toBe('up to hop 3 (RETN)')
  })

  it('keeps the trace loss when the game does not report any', () => {
    const lossless = {
      ...measured,
      trace: measure({ lossPct: 1.5 }),
      game: { ...game, lossPct: null },
    }
    expect(matchMeasure(lossless)?.lossPct).toBe(1.5)
    expect(sessionVerdict([lossless], [])?.title).toBe(`13${NB}ms to the server, up to 1.5% loss`)
  })
})

describe('ping measured by the game before the match', () => {
  const matches = sessionMatches()
  const regionPings = {
    measuredAt: at(15, 40),
    pings: [
      { region: 'Paris', pingMs: 4 },
      { region: 'Frankfurt', pingMs: 13 },
      { region: 'London', pingMs: 14 },
      { region: 'Warsaw', pingMs: 31 },
    ],
  }
  const valorant = { ...matches[0], regionPings }

  it('stays context and never replaces the lower bound of the trace', () => {
    expect(formatFlowPing(matchMeasure(valorant))).toBe(`≥${NB}18${NB}ms`)
    expect(pingSourceNote(valorant, riotRoute())).toBe('up to hop 3 (RETN)')
    expect(regionPingsText(valorant, 'VALORANT')).toBe(
      `Ping measured by VALORANT before the match: Paris 4${NB}ms, Frankfurt 13${NB}ms, London 14${NB}ms`
    )
    expect(regionPingsText(matches[0], 'VALORANT')).toBeNull()
  })
})

describe('formatLoss', () => {
  it('keeps one decimal only for small fractional losses', () => {
    expect(formatLoss(0)).toBe('0%')
    expect(formatLoss(0.4)).toBe('0.4%')
    expect(formatLoss(33.3)).toBe('33%')
    expect(formatLoss(null)).toBe('—')
  })
})

describe('traceTiming', () => {
  const matches = sessionMatches()
  const detail = sessionDetail()

  it('gives the offset when the trace ran during the match', () => {
    expect(traceTiming(matches[0], matches, detail.endedAt)).toEqual({
      kind: 'during',
      offsetSecs: 41,
    })
  })

  it('names the match a shared trace comes from', () => {
    expect(traceTiming(matches[1], matches, detail.endedAt)).toEqual({ kind: 'match', number: 1 })
  })

  it('says when the trace ran after the session', () => {
    const late = { ...matches[1], trace: measure({ startedAt: at(20, 30) }) }
    expect(traceTiming(late, matches, detail.endedAt)).toEqual({ kind: 'after' })
  })

  it('gives the time of a trace taken between matches', () => {
    const between = { ...matches[1], trace: measure({ startedAt: at(15, 53) }) }
    expect(traceTiming(between, matches, detail.endedAt)).toEqual({ kind: 'at', time: at(15, 53) })
  })
})

describe('sessionVerdict', () => {
  it('has nothing to say without matches', () => {
    expect(sessionVerdict([], [])).toBeNull()
  })

  it('blames the ping when the loss stays under its threshold', () => {
    const thresholds = {
      watch: { lossPct: 0.5, jitterMs: 8, overBaselineMs: 20, rttMs: 60 },
      degraded: { lossPct: 2, jitterMs: 15, overBaselineMs: 50, rttMs: 100 },
      critical: { lossPct: 5, jitterMs: 30, overBaselineMs: 100, rttMs: 150 },
    }
    const matches: SessionMatch[] = sessionMatches().map(match =>
      match.number === 1
        ? { ...match, status: 'degraded', trace: measure({ pingMs: 112, lossPct: 0.3 }) }
        : match
    )

    const verdict = sessionVerdict(matches, sessionDetail().traceroutes, thresholds)!

    expect(verdict.status).toBe('degraded')
    expect(verdict.title).toBe(`≥${NB}112${NB}ms ping during match 1`)
    expect(verdict.sentences[0]).toBe(`RETN adds the most: +14${NB}ms.`)
    expect(verdict.zone).toBeNull()
  })

  it('blames the ping when it is far above the usual value', () => {
    const matches: SessionMatch[] = sessionMatches().map(match =>
      match.number === 1
        ? {
            ...match,
            status: 'watch',
            trace: measure({ pingMs: 44, lossPct: 0.3, usual: { medianMs: 4.3, sampleCount: 20 } }),
          }
        : match
    )

    const verdict = sessionVerdict(matches, sessionDetail().traceroutes, thresholds())!

    expect(verdict.status).toBe('watch')
    expect(verdict.title).toBe(`≥${NB}44${NB}ms ping during match 1`)
  })

  it('hides the rest of the route behind a router that loses packets', () => {
    const route = riotRoute()
    route.segments[0].status = 'critical'
    const matches: SessionMatch[] = sessionMatches().map(match =>
      match.trace ? { ...match, status: 'critical', trace: measure({ lossPct: 9 }) } : match
    )

    const verdict = sessionVerdict(matches, [trace(11, RIOT, at(15, 45, 41), route)])!

    expect(verdict.title).toBe('9% loss at home during matches 1 and 2')
    expect(verdict.zone).toBe('home')
    expect(verdict.zones!.home).toMatchObject({ status: 'critical', note: '9% loss' })
    expect(verdict.zones!.isp).toMatchObject({ status: 'unmeasured', note: 'Hidden by the router' })
    expect(verdict.sentences).toContain(
      'On Wi-Fi, move closer to your router or switch to an Ethernet cable.'
    )
  })
})

describe('match watched live', () => {
  const watched = (
    status: SessionMatch['status'],
    incidents: MatchIncident[],
    liveLossPct = 5.6
  ): SessionMatch[] =>
    sessionMatches().map(match =>
      match.number === 2 ? { ...match, status, incidents, liveLossPct } : match
    )
  const loss = recapIncident({ status: 'critical', lossPct: 10.1, pingMs: 3.3 })
  const jitter = recapIncident({
    status: 'watch',
    cause: 'jitter',
    lossPct: 0,
    jitterMs: 11.3,
    startedAt: at(16, 10),
    endedAt: at(16, 10, 23),
  })

  it('shows the loss measured during the match instead of the loss of the trace', () => {
    const [, match] = watched('ok', [])
    expect(match.trace?.lossPct).toBe(0)
    expect(matchMeasure(match)).toMatchObject({ lossPct: 5.6, pingMs: 17.6 })
    expect(measuresNote([match], false)).toContain('measured every second during the match')
    expect(measuresNote(sessionMatches(), false)).toBe(
      'Ping and loss come from one trace per server.'
    )
  })

  it('explains the status with the worst incident', () => {
    const [, match] = watched('critical', [jitter, loss])
    expect(statusReason(match, thresholds())).toBe(
      `2 incidents, the worst lasting 40${NB}s at your ISP at 16:06: 10% loss`
    )
    expect(matchReason(match, thresholds())).toBe('loss')
  })

  it('never blames the loss for an incident of jitter', () => {
    const [, match] = watched('watch', [jitter])
    expect(statusReason(match, thresholds())).toBe(
      `23${NB}s incident at your ISP at 16:10: jitter 11.3${NB}ms`
    )
    expect(matchReason(match, thresholds())).toBeNull()
    expect(sessionVerdict(watched('watch', [jitter]), [], thresholds())?.title).toBe(
      `11.3${NB}ms jitter during match 2`
    )
  })

  it('says a match without incident is fine even when the last router dropped some probes', () => {
    const [, match] = watched('ok', [], 1)
    expect(statusReason(match, thresholds())).toBe(
      `Ping ≥${NB}18${NB}ms and loss 1%, no incident during the match`
    )
  })

  it('leads the session with the incident and the zone it was found in', () => {
    const matches = watched('critical', [loss])
    const verdict = sessionVerdict(matches, sessionDetail().traceroutes, thresholds())!

    expect(verdict.status).toBe('critical')
    expect(verdict.title).toBe('10% loss at your ISP during match 2')
    expect(verdict.sentences[0]).toBe(`40${NB}s incident at your ISP at 16:06: 10% loss.`)
    expect(verdict.zone).toBe('isp')
    expect(verdict.zones!.home).toMatchObject({ status: 'ok' })
    expect(verdict.zones!.isp).toMatchObject({ status: 'critical', note: '10% loss' })
    expect(verdict.zones!.transit).toMatchObject({ note: 'Loss carries on' })
  })

  it('gives the incidents to the diagnostic and to the AI export', () => {
    const matches = watched('critical', [loss])
    expect(sessionDiagnostic(sessionDetail(), matches)).toContain(
      `Very unstable, 40${NB}s incident at your ISP at 16:06: 10% loss`
    )
    const text = generateSessionExport(sessionDetail(), matches)
    expect(text).toContain('loss during the match 5.6% (1 probe per second)')
    expect(text).toContain('critical incident from')
  })
})

describe('matchVerdict', () => {
  const traceroutes = sessionDetail().traceroutes
  const first = (overrides: Partial<SessionMatch>): SessionMatch => ({
    ...sessionMatches()[0],
    ...overrides,
  })
  const second = (overrides: Partial<SessionMatch>): SessionMatch => ({
    ...sessionMatches()[1],
    ...overrides,
  })

  it('states the measured ping, the loss and the incidents of a healthy match', () => {
    const usual = { medianMs: 12.4, sampleCount: 20 }
    const game = {
      measuredAt: at(15, 45, 10),
      sampleCount: 38,
      pingMs: 13.2,
      jitterMs: 2.3,
      lossPct: 0.4,
      packetsLost: 3,
      usual,
    }

    expect(matchVerdict(first({ game, liveLossPct: 0.4 }), traceroutes, thresholds())).toEqual({
      status: 'ok',
      title: `13${NB}ms measured by the game, 0.4% loss, no incident`,
      sentences: [`The usual ping on this server is 12${NB}ms.`],
      advice: null,
      zone: null,
      zones: null,
    })
  })

  it('keeps the lower bound of a silent server and never claims it was watched', () => {
    const verdict = matchVerdict(first({}), traceroutes, thresholds())

    expect(verdict.title).toBe(`≥${NB}18${NB}ms up to hop 3, no loss`)
    expect(verdict.sentences).toEqual([
      "The server doesn't answer pings, which is normal: measured up to hop 3 (RETN).",
    ])
  })

  it('names the worst incident, its place in the match and what to do', () => {
    const incidents = [
      recapIncident({ id: 1, status: 'watch', cause: 'jitter', jitterMs: 9 }),
      recapIncident({ id: 2, status: 'critical', lossPct: 10.1 }),
    ]
    const verdict = matchVerdict(
      second({ status: 'critical', incidents, liveLossPct: 1.3 }),
      traceroutes,
      thresholds()
    )

    expect(verdict.title).toBe(`10% loss at your ISP for 40${NB}s`)
    expect(verdict.sentences).toEqual([
      `It is the worst of the 2 incidents of the match, 12${NB}min 31${NB}s after the start.`,
    ])
    expect(verdict.advice).toContain('send your ISP a report')
    expect(verdict.zones!.isp).toMatchObject({ status: 'critical', note: '10% loss' })
  })

  it('advises on jitter too and says where it was found', () => {
    const incidents = [
      recapIncident({ status: 'watch', cause: 'jitter', jitterMs: 11.3, zone: 'home' }),
    ]
    const verdict = matchVerdict(second({ status: 'watch', incidents }), traceroutes, thresholds())

    expect(verdict.title).toBe(`11.3${NB}ms jitter for 40${NB}s`)
    expect(verdict.sentences[0]).toBe(
      `It is the only incident of the match, at your home, 12${NB}min 31${NB}s after the start.`
    )
    expect(verdict.advice).toContain('Ethernet cable')
    expect(verdict.zone).toBe('home')
  })

  it('admits when an incident could not be located', () => {
    const incidents = [recapIncident({ zone: 'unlocated' })]
    const verdict = matchVerdict(
      second({ status: 'degraded', incidents }),
      traceroutes,
      thresholds()
    )

    expect(verdict.sentences[1]).toBe("The measurements don't say where it comes from.")
    expect(verdict).toMatchObject({ advice: null, zone: null, zones: null })
  })

  it('reports an incident even when no trace answered', () => {
    const match = second({ status: 'degraded', trace: null, incidents: [recapIncident()] })

    expect(matchVerdict(match, [], thresholds()).title).toBe(`4% loss at your ISP for 40${NB}s`)
  })

  it('blames the zone where the loss of the trace starts', () => {
    const route = riotRoute('critical')
    const verdict = matchVerdict(
      first({ status: 'critical', trace: measure({ lossPct: 9 }) }),
      [trace(11, RIOT, at(15, 45, 41), route)],
      thresholds()
    )

    expect(verdict.title).toBe('9% loss at RETN')
    expect(verdict.sentences).toEqual(['The loss starts on the transit and carries on to hop 3.'])
    expect(verdict.advice).toContain('it picks the transit')
    expect(verdict.zone).toBe('transit')
  })

  it('compares a high ping with the usual one', () => {
    const usual = { medianMs: 4.3, sampleCount: 20 }
    const verdict = matchVerdict(
      first({ status: 'watch', trace: measure({ pingMs: 44, usual }) }),
      traceroutes,
      thresholds()
    )

    expect(verdict.title).toBe(`Ping ≥${NB}44${NB}ms against ≥${NB}4.3${NB}ms usually`)
    expect(verdict.sentences[0]).toBe(`RETN adds the most: +14${NB}ms.`)
    expect(verdict.advice).toBeNull()
  })

  it('waits for the measurement while the session runs', () => {
    const [, , third] = sessionMatches()

    expect(matchVerdict(third, [], thresholds(), true).title).toBe('Match 3 is not measured yet')
    expect(matchVerdict(third, [], thresholds()).title).toBe('Match 3 could not be measured')
  })
})

describe('sessionDiagnostic', () => {
  it('writes a readable summary in the language of the app', () => {
    const text = sessionDiagnostic(sessionDetail(), sessionMatches())
    const lines = text.split('\n')

    expect(lines[0]).toBe('GameRoute diagnostic: VALORANT')
    expect(lines[1]).toMatch(/15:40 → 20:14, 4\sh 34\smin$/)
    expect(text).toContain(`Good: ≥${NB}18${NB}ms to the server, no loss`)
    expect(text).toContain(
      `Your home +0.6${NB}ms → Your ISP, SFR (AS15557) +3.0${NB}ms → Transit, RETN (AS9002) +14${NB}ms → Riot Games (doesn't answer pings) = ≥${NB}18${NB}ms`
    )
    expect(text).toContain(
      `1. 15:45, 6:36, Riot Games, UDP 7284, ping ≥${NB}18${NB}ms (measured up to hop 3 (RETN), trace at 0:41), loss 0%, jitter 1.0${NB}ms, Good, voice Microsoft, Paris, UDP 27020: 14${NB}ms`
    )
    expect(text).toContain(
      '3. 16:27, 42:36, Riot Games, UDP 7220, ping —, loss —, jitter —, Not measurable'
    )
    expect(lines[lines.length - 1]).toBe(
      'Ping, loss and jitter come from one trace per server. Jitter is the spread of its 3 probes.'
    )
  })

  it('says so when the session has no match', () => {
    const text = sessionDiagnostic(sessionDetail({ ipPeriods: [], traceroutes: [] }), [])
    expect(text.split('\n').slice(-1)[0]).toBe('No match in this session')
  })
})

describe('generateSessionExport', () => {
  it('adds the matches and the route by operator for the AI', () => {
    const text = generateSessionExport(sessionDetail(), sessionMatches())

    expect(text).toContain('<matches>')
    expect(text).toContain(
      `- Match 1, started ${new Date(at(15, 45))
        .toISOString()
        .replace('T', ' ')
        .replace(/\.\d+Z$/, ' UTC')}: ${RIOT} UDP:7284 (Riot Games, Inc, AS6507)`
    )
    expect(text).toContain(`ping >= 17.6${NB}ms up to hop 3 (server silent)`)
    expect(text).toContain('  Voice: 20.47.65.180 UDP:27020 (Microsoft Corporation, AS8075, Paris)')
    expect(text).toContain('<routes-by-operator>')
    expect(text).toContain('transit RETN Limited AS9002 +14.0 ms (hops 3-4)')
  })
})
