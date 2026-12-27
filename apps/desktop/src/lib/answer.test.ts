import { describe, expect, it } from 'vitest'

import type { SessionMatch } from '@/types/backend'
import {
  measure,
  recapIncident,
  riotRoute,
  sessionDetail,
  sessionMatches,
  thresholds,
  trace,
  RIOT,
  at,
} from '@/test/session-fixtures'
import { matchAnswer, sessionAnswer, type AnswerStep } from './answer'

const NB = '\u00a0'
const { traceroutes } = sessionDetail()
const options = { thresholds: thresholds() }

function match(overrides: Partial<SessionMatch> = {}): SessionMatch {
  return { ...sessionMatches()[1], liveLossPct: 0, ...overrides }
}

function hit(overrides: Parameters<typeof recapIncident>[0] = {}): SessionMatch {
  const incident = recapIncident(overrides)
  return match({ status: incident.status, incidents: [incident] })
}

const answer = (item: SessionMatch, traces = traceroutes) => matchAnswer(item, traces, options)
const words = (steps: AnswerStep[]) => steps.map(step => [step.name, step.word])

describe('matchAnswer', () => {
  it('says a good match is good, with nothing to do', () => {
    const usual = { medianMs: 17, sampleCount: 20 }
    const result = answer(match({ trace: measure({ usual }) }))

    expect(result.status).toBe('ok')
    expect(result.title).toBe('Good connection, nothing to report')
    expect(result.lead).toEqual([
      'Your ping stayed as usual, and GameRoute measured no interruption.',
    ])
    expect(words(result.steps)).toEqual([
      ['Your place', 'Nothing to report'],
      ['SFR', 'Nothing to report'],
      ['RETN', 'Nothing to report'],
      ['Game server', 'Not measurable'],
    ])
    expect(result.steps.at(-1)!.note).toBe(
      "It is normal: Riot Games does not answer GameRoute's tests."
    )
    expect(result.advice).toBeNull()
    expect(result.report).toBeNull()
  })

  it('never claims an unusual ping is as usual, nor a lossy match free of loss', () => {
    const usual = { medianMs: 4, sampleCount: 20 }
    expect(answer(match({ trace: measure({ usual }) })).lead).toEqual([
      'GameRoute measured no interruption during the match.',
      `Your ping was at least 18${NB}ms, against 4${NB}ms usually, nothing serious.`,
    ])
    const game = {
      measuredAt: at(20, 0),
      sampleCount: 40,
      pingMs: 18,
      jitterMs: null,
      lossPct: 0.2,
      packetsLost: 3,
      usual,
    }
    expect(answer(match({ game })).lead[0]).toBe(
      'A little data was lost (0.2%), too little to affect the match.'
    )
  })

  it('does not report the loss of a router that only ignores probes', () => {
    expect(answer(match({ liveLossPct: 8 })).lead[0]).toBe(
      'GameRoute measured no interruption during the match.'
    )
  })

  it('says when a match was only measured once', () => {
    const result = answer(match({ liveLossPct: null }))
    expect(result.lead[0]).toContain('did not follow this match throughout')
    expect(result.steps[0].note).toBe('Normal when it was measured.')
  })

  it('leaves the relay out when the route has none', () => {
    const route = riotRoute()
    const direct = {
      ...route,
      lastRespondingHop: 2,
      segments: route.segments.filter(segment => segment.zone !== 'transit'),
    }
    const steps = answer(match(), [trace(11, RIOT, at(15, 45), direct)]).steps
    expect(steps.map(step => step.zone)).toEqual(['home', 'isp', 'service'])
  })

  it('uses the ping noted by the game for the server', () => {
    const game = {
      measuredAt: at(16, 0),
      sampleCount: 30,
      pingMs: 13,
      jitterMs: 1,
      lossPct: 0,
      packetsLost: 0,
      usual: null,
    }
    const server = answer(match({ game })).steps.at(-1)!
    expect(server).toMatchObject({ status: 'ok', note: 'Ping noted by the game itself.' })
  })

  it('names the provider, clears the router and offers a report', () => {
    const result = answer(hit())

    expect(result.title).toBe('The problem was at SFR')
    expect(result.lead).toEqual([
      `For 40${NB}s, some of the data between you and the game was lost.`,
      'Your router is not the cause.',
    ])
    expect(result.advice).toBe(
      'Nothing to change at your place. If it happens again, send SFR a report.'
    )
    expect(result.report).toBe('SFR')
    expect(words(result.steps)).toEqual([
      ['Your place', 'Nothing to report'],
      ['SFR', 'Unstable'],
      ['RETN', 'Not measurable'],
      ['Game server', 'Not measurable'],
    ])
    expect(result.steps[1]).toMatchObject({
      guilty: true,
      status: 'degraded',
      note: 'From 16:06 to 16:07. 4% of the data lost.',
    })
    expect(result.steps[2].note).toBe('Hidden by the problem before it.')
  })

  it('places a relay after the provider and still sends the report to the provider', () => {
    const result = answer(hit({ zone: 'transit', operator: 'RETN Limited' }))
    expect(result.title).toBe('The problem was at RETN, past SFR')
    expect(result.lead.at(-1)).toBe('Neither your router nor SFR is the cause.')
    expect(result.report).toBe('SFR')
  })

  it('points at home without a report to send', () => {
    const result = answer(hit({ zone: 'home' }))
    expect(result.title).toBe('The problem was at your place')
    expect(result.advice).toContain('Ethernet')
    expect(result.report).toBeNull()
  })

  it('stays vague when only the provider is cleared', () => {
    const result = answer(hit({ zone: 'after_isp' }))
    expect(result.title).toBe('The problem was past SFR')
    expect(words(result.steps).slice(2)).toEqual([
      ['RETN', 'Maybe here'],
      ['Game server', 'Maybe here'],
    ])
    expect(result.steps.some(step => step.guilty)).toBe(false)
  })

  it('accuses nobody when the origin is unknown', () => {
    const result = answer(hit({ zone: null }))
    expect(result.title).toBe(`Unstable connection for 40${NB}s`)
    expect(result.lead).toContain('The measurements do not tell where it came from.')
    expect(result.steps).toEqual([])
    expect(result.advice).toBeNull()
    expect(result.report).toBeNull()
  })

  it('keeps a minor moment minor', () => {
    const result = answer(hit({ status: 'watch', cause: 'jitter', jitterMs: 9 }))
    expect(result.title).toBe(`Slightly unstable connection for 40${NB}s, at SFR`)
    expect(result.lead[0]).toBe('Your ping kept jumping around.')
    expect(result.report).toBeNull()
  })

  it('calls a high ping by its name', () => {
    const result = answer(hit({ cause: 'latency', zone: null }))
    expect(result.title).toBe(`High ping for 40${NB}s`)
    expect(result.lead[0]).toBe(`Your ping rose to at least 31${NB}ms, instead of about 18${NB}ms.`)
  })

  it('counts the other unstable moments', () => {
    const item = hit()
    item.incidents.push(recapIncident({ id: 2, status: 'watch' }))
    expect(answer(item).lead).toContain('It was the worst of 2 unstable moments.')
  })

  it('explains a match rated on one measurement', () => {
    const high = {
      ...match({ liveLossPct: null, status: 'watch' }),
      trace: measure({ pingMs: 70 }),
    }
    const result = answer(high)
    expect(result.title).toBe('Ping a bit high')
    expect(result.lead[0]).toBe(`Your ping was at least 70${NB}ms.`)
  })

  it('never turns a missing measurement into a verdict', () => {
    const [, , unmeasured] = sessionMatches()
    expect(answer(unmeasured)).toMatchObject({
      status: 'unmeasured',
      title: 'Match 3 could not be measured',
      steps: [],
    })
    expect(matchAnswer(unmeasured, traceroutes, { ongoing: true }).title).toBe(
      'Match 3 is not measured yet'
    )
  })
})

describe('sessionAnswer', () => {
  const session = (matches: SessionMatch[]) => sessionAnswer(matches, traceroutes, options)

  it('counts the good matches it measured', () => {
    const [first, second, unmeasured] = sessionMatches()
    expect(session([first, second])!.title).toBe('Good connection on your 2 matches')
    expect(session([])).toBeNull()

    const partial = session([first, second, unmeasured])!
    expect(partial.title).toBe('Good connection on the 2 matches measured')
    expect(partial.lead).toContain('1 match could not be measured.')
    expect(session([first, unmeasured])!.title).toBe('Good connection during the match measured')
  })

  it('does not blame every match on the place of the worst one', () => {
    const atHome = hit({ status: 'watch', zone: 'home', operator: null })
    const result = session([hit(), atHome, atHome])!

    expect(result.title).toBe('Unstable connection, 3 matches out of 3, the worst at SFR')
    expect(result.steps).toEqual([])
    expect(result.report).toBeNull()
    expect(session([hit(), hit()])!.title).toBe('Unstable connection, 2 matches out of 2, at SFR')
  })

  it('says how many matches were hit and where', () => {
    const result = session([match({ number: 1 }), hit(), sessionMatches()[2]])!
    expect(result.title).toBe('Unstable connection, 1 match out of 2, at SFR')
    expect(result.status).toBe('degraded')
    expect(result.report).toBe('SFR')
    expect(result.steps.find(step => step.guilty)?.name).toBe('SFR')
  })
})
