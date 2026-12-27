import { describe, expect, it } from 'vitest'

import { atMatch, homeFault, liveStatus, transitFault, waitingStatus } from '@/test/live-fixtures'
import { miniAnswer } from './mini-answer'

const now = Date.parse(atMatch(600))
const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ')

function reached() {
  const status = liveStatus()
  return { ...status, primary: { ...status.primary!, atLeast: false } }
}

describe('miniAnswer', () => {
  it('says how long everything has been fine, with a ping in plain figures', () => {
    const answer = miniAnswer(reached(), now)
    expect(answer).toMatchObject({ status: 'ok', title: 'Good connection' })
    expect(plain(answer.text)).toBe('Nothing to report for 10 min.')
    expect(plain(answer.ping)).toBe('18 ms')
  })

  it('marks a ping that stops before the server', () => {
    expect(plain(miniAnswer(liveStatus(), now).ping)).toBe('≥ 18 ms')
  })

  it('stops promising a result the server never gives', () => {
    const measuring = (seconds: number) =>
      miniAnswer(
        liveStatus({
          state: 'measuring',
          primary: null,
          status: 'unmeasured',
          stateSince: atMatch(0),
          updatedAt: atMatch(seconds),
        }),
        now
      ).title
    expect(measuring(20)).toBe('The measurement is starting')
    expect(measuring(90)).toBe('No measurement yet')
  })

  it('names the operator and clears the router', () => {
    const answer = miniAnswer(liveStatus(transitFault()), now)
    expect(answer).toMatchObject({ status: 'degraded', short: 'Unstable, RETN' })
    expect(plain(answer.text)).toBe('For 5 min, at RETN, past SFR. Your router is fine.')
  })

  it('never clears the router when the problem is at home', () => {
    const answer = miniAnswer(liveStatus(homeFault()), now)
    expect(plain(answer.text)).toBe('For 7 min, at your place.')
  })

  it('shows no ping nor status without a measure', () => {
    const quiet = [
      miniAnswer(null, now),
      miniAnswer(waitingStatus(), now),
      miniAnswer(liveStatus({ state: 'measuring', primary: null, status: 'unmeasured' }), now),
      miniAnswer(liveStatus({ state: 'frozen', lastSampleAt: atMatch(560) }), now),
    ]
    expect(quiet.map(({ status, ping }) => [status, ping])).toEqual(quiet.map(() => [null, null]))
    expect(plain(quiet[3].text)).toBe('No new measurement for 40 s.')
  })
})
