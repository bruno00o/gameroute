import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { atMatch, liveStatus, transitFault } from '@/test/live-fixtures'
import { PlainMini } from './plain-mini'

const now = Date.parse(atMatch(600))

afterEach(cleanup)

function renderMini(props: Partial<Parameters<typeof PlainMini>[0]> = {}) {
  const handlers = { onCollapsedChange: vi.fn(), onClose: vi.fn() }
  render(<PlainMini status={liveStatus()} now={now} collapsed={false} {...handlers} {...props} />)
  return handlers
}

describe('PlainMini', () => {
  it('shows the state in words and the ping, without technical figures', () => {
    renderMini()

    expect(screen.getByText('VALORANT')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Good connection')
    expect(document.querySelector('[data-slot=mini-value]')).toHaveTextContent(/^≥\s18\sms$/)
    expect(document.body).not.toHaveTextContent(/jitter|loss|hop/)
  })

  it('fits the state and the operator in the bar', () => {
    renderMini({ collapsed: true, status: liveStatus(transitFault()) })

    expect(screen.getByRole('status')).toHaveTextContent('Unstable, RETN')
    expect(document.querySelector('[data-slot=mini-window]')).toHaveAttribute('data-collapsed')
  })

  it('collapses, expands and closes', async () => {
    const user = userEvent.setup()
    const handlers = renderMini()

    await user.click(screen.getByRole('button', { name: 'Collapse to a bar' }))
    expect(handlers.onCollapsedChange).toHaveBeenCalledWith(true)
    await user.click(screen.getByRole('button', { name: 'Close the mini window' }))
    expect(handlers.onClose).toHaveBeenCalledOnce()
  })
})
