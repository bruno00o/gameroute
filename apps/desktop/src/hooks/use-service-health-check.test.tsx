import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'

import { checkCaptureServiceStatus } from '@/lib/tauri'
import { useServiceHealthCheck } from '@/hooks/use-service-health-check'

vi.mock('@/lib/tauri', () => ({ checkCaptureServiceStatus: vi.fn() }))

const up = { running: true, error: null }
const down = { running: false, error: 'not found' }

function renderCheck() {
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useServiceHealthCheck(), { wrapper }).result
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(checkCaptureServiceStatus).mockResolvedValue(up)
})

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('Capture service check', () => {
  it('notices within a minute that a running service has stopped, then that it is back', async () => {
    const result = renderCheck()
    await wait(0)
    expect(result.current).toEqual({ isServiceRunning: true, isLoading: false })

    vi.mocked(checkCaptureServiceStatus).mockResolvedValue(down)
    await wait(59_000)
    expect(result.current.isServiceRunning).toBe(true)
    await wait(1_100)
    expect(result.current.isServiceRunning).toBe(false)

    vi.mocked(checkCaptureServiceStatus).mockResolvedValue(up)
    await wait(10_100)
    expect(result.current.isServiceRunning).toBe(true)
  })

  it('stays quiet while the window is hidden and checks as soon as it is shown again', async () => {
    const result = renderCheck()
    await wait(0)
    act(() => focusManager.setFocused(false))
    vi.mocked(checkCaptureServiceStatus).mockClear().mockResolvedValue(down)
    await wait(180_000)
    expect(checkCaptureServiceStatus).not.toHaveBeenCalled()

    act(() => focusManager.setFocused(true))
    await wait(0)
    expect(checkCaptureServiceStatus).toHaveBeenCalledTimes(1)
    expect(result.current.isServiceRunning).toBe(false)
  })
})
