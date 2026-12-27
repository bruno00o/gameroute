import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { addFeltLag, removeFeltLag } from '@/lib/tauri'
import { LagButton } from './lag-button'

vi.mock('@/lib/tauri', () => ({ addFeltLag: vi.fn(), removeFeltLag: vi.fn() }))

const NOW = '2026-12-25T22:00:25.000Z'

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW) })
  vi.mocked(addFeltLag).mockResolvedValue({ id: 5, sessionId: 7, feltAt: NOW, precise: true })
  vi.mocked(removeFeltLag).mockResolvedValue()
  render(<LagButton sessionId={7} />)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

async function press(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

describe('LagButton', () => {
  it('notes the moment in one click, then offers the button again', async () => {
    await press('I felt a lag')

    expect(addFeltLag).toHaveBeenCalledExactlyOnceWith(7, NOW, true)
    expect(screen.getByRole('status')).toHaveTextContent(/^Lag noted at /)

    act(() => vi.advanceTimersByTime(10_000))
    expect(screen.getByRole('button', { name: 'I felt a lag' })).toBeInTheDocument()
    expect(removeFeltLag).not.toHaveBeenCalled()
  })

  it('takes a click back', async () => {
    await press('I felt a lag')
    await press('Undo')

    expect(removeFeltLag).toHaveBeenCalledExactlyOnceWith(5)
    expect(screen.getByRole('button', { name: 'I felt a lag' })).toBeInTheDocument()
  })

  it('says so when the lag could not be noted', async () => {
    vi.mocked(addFeltLag).mockRejectedValue(new Error('locked'))
    await press('I felt a lag')

    expect(screen.getByRole('alert')).toHaveTextContent('The lag could not be noted. Try again.')
    expect(screen.getByRole('button', { name: 'I felt a lag' })).toBeEnabled()
  })
})
