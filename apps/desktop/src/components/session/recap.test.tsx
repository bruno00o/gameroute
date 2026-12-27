import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { matchRecap, recapCells, sessionDetail, sessionMatches } from '@/test/session-fixtures'
import { MatchScreen, type MatchScreenProps } from './match-screen'
import { MatchTimeline } from './match-timeline'

vi.mock('@/lib/tauri', () => ({ resolveAsn: vi.fn(() => new Promise(() => {})) }))
vi.mock('@/components/route/route-map', () => ({ RouteMap: () => null }))

afterEach(cleanup)

const matches = sessionMatches()
const match = matches[1]

function renderMatch(props: Partial<MatchScreenProps> = {}) {
  return render(
    <MatchScreen
      detail={sessionDetail()}
      matches={matches}
      match={match}
      recap={matchRecap()}
      detailed
      {...props}
    />
  )
}

describe('MatchTimeline', () => {
  it('draws one cell per slice and colours only the flagged ones', () => {
    const { container } = render(
      <MatchTimeline cells={recapCells(10, [4])} bucketSecs={30} durationSecs={300} />
    )

    const cells = [...container.querySelectorAll('ol > li')]
    expect(cells).toHaveLength(10)
    expect(cells.map(cell => cell.getAttribute('data-status'))).toEqual([
      'unmeasured',
      'ok',
      'ok',
      'ok',
      'degraded',
      'ok',
      'ok',
      'ok',
      'ok',
      'ok',
    ])
    expect(cells[4]).toHaveAttribute('title', '2:00–2:30, Unstable, 14 ms')
    expect(cells[1].className).toContain('bg-measured')
    expect(cells[4].className).toContain('bg-degraded')
  })

  it('leaves the latency line broken where nothing was measured', () => {
    const cells = recapCells(6)
    cells[3] = { ...cells[3], pingMs: null, status: 'unmeasured' }
    const { container } = render(<MatchTimeline cells={cells} bucketSecs={30} durationSecs={180} />)

    expect(container.querySelectorAll('svg path')).toHaveLength(2)
    expect(screen.getByText('max 15 ms')).toBeInTheDocument()
  })

  it('only legends the statuses it shows', () => {
    render(<MatchTimeline cells={recapCells(4)} bucketSecs={30} durationSecs={120} />)

    const legend = screen.getByRole('figure').querySelector('figcaption')!
    expect(legend).toHaveTextContent('Under the thresholds')
    expect(legend).toHaveTextContent('No measurement')
    expect(legend).not.toHaveTextContent('Unstable')
  })
})

describe('MatchScreen with a recap', () => {
  it('adds the timeline and the incidents of the match', () => {
    renderMatch()

    const timeline = screen.getByRole('region', { name: 'The match, in 30 s slices' })
    expect(timeline.querySelectorAll('[data-slot=match-timeline] li')).toHaveLength(63)
    expect(timeline).toHaveTextContent('1 incident')
  })

  it('lists the incident with its range and the provenance of its figures', () => {
    renderMatch()

    const incidents = screen.getByRole('list', { name: 'Incidents' })
    expect(incidents).toHaveTextContent('12:31 → 13:11 (40 s)')
    expect(incidents).toHaveTextContent('at your ISP')
    expect(incidents).toHaveTextContent('ping ≥ 31 ms')
    expect(incidents).toHaveTextContent('measured up to hop 5')
  })

  it('labels the game ping and keeps the probes as their own rows', () => {
    renderMatch()

    const rows = document.querySelectorAll('[data-point]')
    expect([...rows].map(row => row.getAttribute('data-point'))).toEqual(['floor', 'game'])
    expect(rows[0]).toHaveTextContent('Up to hop 5')
    expect(rows[0]).toHaveTextContent('≥ 4.7 ms')
    expect(rows[1]).toHaveTextContent('Measured by the game')
    expect(rows[1]).toHaveTextContent('7,600 packets')
  })

  it('gives the median figures of the whole match instead of one trace', () => {
    renderMatch()

    const figures = screen.getByRole('region', { name: 'This match' })
    expect(figures).toHaveTextContent('Median ping')
    expect(figures).toHaveTextContent('13 ms')
    expect(figures).not.toHaveTextContent('From the trace')
  })

  it('falls back to the trace when only the router was probed', () => {
    const [floor] = matchRecap().points
    renderMatch({
      recap: matchRecap({ primary: null, points: [{ ...floor, point: 'gateway' }] }),
    })

    expect(screen.getByRole('region', { name: 'This match' })).toHaveTextContent('From the trace')
    expect(screen.getByRole('region', { name: 'What was measured' })).toHaveTextContent(
      'Your router'
    )
  })

  it('says there is no incident instead of colouring a healthy match', () => {
    renderMatch({ recap: matchRecap({ incidents: [], cells: recapCells(63) }) })

    expect(document.querySelector('[data-slot=verdict]')).toHaveAttribute('data-status', 'ok')
    expect(screen.getByText(/No confirmed incident during the match/)).toBeInTheDocument()
    expect(document.querySelectorAll('[data-status=degraded]')).toHaveLength(0)
  })

  it('leaves an older match without probes to its trace', () => {
    renderMatch({ recap: matchRecap({ points: [], primary: null, incidents: [] }) })

    expect(document.querySelector('[data-slot=match-timeline]')).toBeNull()
    expect(screen.getByRole('region', { name: 'This match' })).toHaveTextContent('From the trace')
  })
})
