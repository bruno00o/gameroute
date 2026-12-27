import { describe, expect, it } from 'vitest'

import type { FeltLagReview } from '@/types/backend'
import type { Answer } from '@/lib/answer'
import { at, feltLag, recapIncident } from '@/test/session-fixtures'
import { lagAnswer, wasSeen, withFeltLags } from './felt-lag'

const names = { game: 'VALORANT', network: 'SFR' }
const loss = { trace: 'loss' as const, at: at(16, 5) }
const unmeasured = { trace: 'unmeasured' as const, at: null }

const answer: Answer = {
  status: 'ok',
  title: 'Good connection, nothing to report',
  lead: ['Some data was lost, too little to matter.'],
  steps: [],
  advice: null,
  report: null,
}

function told(patch: Partial<FeltLagReview>) {
  return lagAnswer(feltLag(patch), names)
}

describe('lagAnswer', () => {
  it('believes the player when only the game noted a loss, without naming a culprit', () => {
    const { title, body, lines } = told({ game: loss })

    expect(title).toMatch(/^You were right about /)
    expect(body).toBe(
      'Your router and SFR were answering normally, so the measurements do not tell where it came from.'
    )
    expect(lines.map(({ name, status }) => [name, status])).toEqual([
      ['Your router', 'ok'],
      ['SFR', 'ok'],
      ['VALORANT', 'watch'],
    ])
    expect(lines[2].text).toMatch(/^Data lost at /)
  })

  it('names the place of a confirmed incident', () => {
    const { body, lines } = told({
      network: loss,
      incident: recapIncident({ status: 'critical', operator: 'SFR' }),
    })

    expect(body).toBe('The problem was at SFR. Your router is not the cause.')
    expect(lines[1].status).toBe('critical')
  })

  it('blames the router only when it stumbled, and clears it only when it answered', () => {
    expect(told({ home: loss, network: loss }).body).toMatch(/It probably came from your place/)
    expect(told({ network: loss }).body).toMatch(/past your router, which is not the cause/)
    expect(told({ home: unmeasured, network: loss }).body).toBe(
      'The measurements do not tell where it came from.'
    )
  })

  it('says what it does not measure when it saw nothing', () => {
    const { title, body } = told({})

    expect(title).toMatch(/^GameRoute saw nothing at /)
    expect(body).toMatch(/game server or your PC, which GameRoute does not measure/)
  })

  it('never says it saw nothing when it was not measuring', () => {
    const { title, lines } = told({ game: unmeasured, home: unmeasured, network: unmeasured })

    expect(title).toMatch(/^No measurement at /)
    expect(lines).toEqual([])
  })
})

describe('withFeltLags', () => {
  it('changes the answer of a good match only', () => {
    const lag = feltLag({ game: loss })
    const bad = { ...answer, status: 'degraded' as const }

    expect(withFeltLags(bad, [lag])).toBe(bad)
    expect(withFeltLags(answer, [])).toBe(answer)
    const changed = withFeltLags(answer, [lag, feltLag({ id: 2 })])
    expect(changed.title).toMatch(/^Good connection, except for a lag at /)
    expect(changed.lead).toEqual(['The rest of the match went without a measured problem.'])
  })

  it('keeps an unseen lag in the title without confirming it', () => {
    expect(wasSeen(feltLag())).toBe(false)
    expect(withFeltLags(answer, [feltLag()]).title).toMatch(
      /^No interruption measured, one lag felt at /
    )
    expect(withFeltLags(answer, [feltLag(), feltLag({ id: 2 })]).title).toBe(
      'No interruption measured, 2 lags felt'
    )
  })
})
