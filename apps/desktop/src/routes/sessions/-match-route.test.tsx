import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'

import {
  addFeltLag,
  getMatchRecap,
  getSessionDetail,
  getSessionMatches,
  getSeverityThresholds,
  retryTraceroutes,
} from '@/lib/tauri'
import {
  at,
  feltLag,
  matchRecap,
  sessionDetail,
  sessionMatches,
  thresholds,
} from '@/test/session-fixtures'
import { Route as SessionRoute } from './$id'
import { Route as MatchRoute } from './$id.matches.$n'

vi.mock('@/lib/tauri', () => ({
  addFeltLag: vi.fn(),
  removeFeltLag: vi.fn(),
  getMatchRecap: vi.fn(),
  getSessionDetail: vi.fn(),
  getSessionMatches: vi.fn(),
  getSeverityThresholds: vi.fn(),
  deleteSession: vi.fn(),
  retryTraceroutes: vi.fn(),
  resolveAsn: vi.fn(() => new Promise(() => {})),
}))

vi.mock('@/lib/export-csv', () => ({ exportSessionDetail: vi.fn() }))
vi.mock('@/components/route/route-map', () => ({ RouteMap: () => null }))

const rootRoute = createRootRoute()
const sessionRoute = SessionRoute.update({
  id: '/sessions/$id',
  path: '/sessions/$id',
  getParentRoute: () => rootRoute,
} as never)
const matchRoute = MatchRoute.update({
  id: '/matches/$n',
  path: '/matches/$n',
  getParentRoute: () => sessionRoute,
} as never)
const reportsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/reports' })
const routeTree = rootRoute.addChildren([sessionRoute.addChildren([matchRoute]), reportsRoute])

function renderAt(url: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.mocked(getSessionDetail).mockResolvedValue(sessionDetail())
  vi.mocked(getSessionMatches).mockResolvedValue(sessionMatches())
  vi.mocked(getSeverityThresholds).mockResolvedValue(thresholds())
  vi.mocked(getMatchRecap).mockResolvedValue(null)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Match route', () => {
  it('opens a match from its number', async () => {
    renderAt('/sessions/1/matches/3')

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Match 3, 16:27 → 17:09'
    )
  })

  it('sends an old ?period= link to its match', async () => {
    const router = renderAt('/sessions/1?period=102')

    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/1/matches/2'))
    expect(router.state.location.search).toEqual({})
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Match 2, 15:54 → 16:25'
    )
  })

  it('sends an old link to a linked voice period to its match', async () => {
    const router = renderAt('/sessions/1?period=201')

    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/1/matches/1'))
  })

  it('falls back to the session for a period outside any match', async () => {
    const router = renderAt('/sessions/1?period=202')

    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(router.state.location.pathname).toBe('/sessions/1')
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'VALORANT, 15:40 → 20:14'
    )
  })

  it('retries the missing traces only when the session still allows it', async () => {
    const user = userEvent.setup()
    vi.mocked(getSessionDetail).mockResolvedValue(sessionDetail({ canRetryTraces: true }))
    vi.mocked(retryTraceroutes).mockResolvedValue(undefined)
    renderAt('/sessions/1')

    await user.click(await screen.findByRole('button', { name: 'More actions' }))
    vi.mocked(getSessionDetail).mockResolvedValue(sessionDetail())
    await user.click(await screen.findByRole('menuitem', { name: 'Retry missing traces' }))
    expect(retryTraceroutes).toHaveBeenCalledWith(1)

    await user.click(await screen.findByRole('button', { name: 'More actions' }))
    await screen.findByRole('menuitem', { name: 'Export CSV' })
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Retry missing traces' })).toBeNull()
    )
  })

  it('says when a match is not in the session', async () => {
    renderAt('/sessions/1/matches/9')

    expect(await screen.findByText('This match is not in the session.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to the session' })).toBeInTheDocument()
  })
  it('checks a felt lag and shows the answer without reloading the page', async () => {
    const user = userEvent.setup()
    vi.mocked(addFeltLag).mockResolvedValue({
      id: 1,
      sessionId: 1,
      feltAt: at(16, 9),
      precise: false,
    })
    vi.mocked(getMatchRecap)
      .mockResolvedValueOnce(matchRecap())
      .mockResolvedValue(matchRecap({ feltLags: [feltLag()] }))
    renderAt('/sessions/1/matches/2')

    await user.click(await screen.findByRole('button', { name: 'I felt a lag' }))
    await user.click(screen.getByRole('button', { name: 'Check this moment' }))

    expect(await screen.findByText(/^GameRoute saw nothing at/)).toBeInTheDocument()
    expect(addFeltLag).toHaveBeenCalledExactlyOnceWith(1, expect.any(String), false)
  })

  it('adds the timeline of the match when it was measured live', async () => {
    vi.mocked(getMatchRecap).mockResolvedValue(matchRecap())
    renderAt('/sessions/1/matches/2')

    expect(
      await screen.findByRole('region', { name: 'The match, minute by minute' })
    ).toBeInTheDocument()
    expect(getMatchRecap).toHaveBeenCalledWith(1, 102)
  })

  it('leaves an older match without a timeline', async () => {
    renderAt('/sessions/1/matches/2')

    await screen.findByRole('heading', { level: 1 })
    await waitFor(() => expect(getMatchRecap).toHaveBeenCalled())
    await waitFor(() => expect(document.querySelector('[data-slot=timeline-pending]')).toBeNull())
    expect(document.querySelector('[data-slot=match-timeline]')).toBeNull()
  })

  it('keeps the place of the timeline while it loads', async () => {
    vi.mocked(getMatchRecap).mockReturnValue(new Promise(() => {}))
    renderAt('/sessions/1/matches/2')

    await screen.findByRole('heading', { level: 1 })
    expect(document.querySelector('[data-slot=timeline-pending]')).toBeInTheDocument()
    expect(document.querySelector('[data-slot=answer]')).toBeInTheDocument()
  })

  it('prepares a report from the match', async () => {
    const router = renderAt('/sessions/1/matches/2')

    await userEvent.click(await screen.findByRole('button', { name: 'Prepare a report' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/reports'))
    expect(router.state.location.search).toEqual({ session: 1 })
  })

  it('sums up the session, then opens a match from the list', async () => {
    const user = userEvent.setup()
    const router = renderAt('/sessions/1')

    const answer = await waitFor(() => {
      const found = document.querySelector('[data-slot=answer]') as HTMLElement
      expect(found).not.toBeNull()
      return found
    })
    expect(answer).toHaveTextContent('Good connection on the 2 matches measured')
    const matches = screen.getByRole('region', { name: 'Matches' })
    expect(within(matches).getByRole('row', { name: /Match 3/ })).toHaveTextContent('Not measured')

    await user.click(within(matches).getByRole('row', { name: /Match 2/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/1/matches/2'))
  })
})
