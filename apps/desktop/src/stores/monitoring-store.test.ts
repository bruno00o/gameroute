import { afterEach, describe, expect, it } from 'vitest'
import { selectLiveState, useMonitoringStore } from './monitoring-store'
import type { MonitoringStatusResponse } from '@/types/backend'

const { getState } = useMonitoringStore

afterEach(() => {
  getState().reset()
})

describe('monitoring-store initial state', () => {
  it('starts idle', () => {
    const state = getState()
    expect(state.isMonitoring).toBe(false)
    expect(state.currentGame).toBeNull()
    expect(state.isManualMode).toBe(false)
    expect(state.currentSessionId).toBeNull()
  })
})

describe('setStatus', () => {
  it('sets monitoring status from backend response', () => {
    const status: MonitoringStatusResponse = {
      isMonitoring: true,
      currentGame: {
        gameName: 'Valorant',
        pid: 1234,
        detectedAt: '2026-01-31T10:00:00Z',
        exePath: null,
        icon: null,
        isManual: false,
      },
      isManualMode: false,
      currentSessionId: 42,
    }

    getState().setStatus(status)

    expect(getState().isMonitoring).toBe(true)
    expect(getState().currentGame?.gameName).toBe('Valorant')
    expect(getState().isManualMode).toBe(false)
    expect(getState().currentSessionId).toBe(42)
  })

  it('sets manual mode status', () => {
    const status: MonitoringStatusResponse = {
      isMonitoring: true,
      currentGame: {
        gameName: 'Unknown',
        pid: 5678,
        detectedAt: '2026-01-31T10:00:00Z',
        exePath: null,
        icon: null,
        isManual: true,
      },
      isManualMode: true,
      currentSessionId: null,
    }

    getState().setStatus(status)

    expect(getState().isManualMode).toBe(true)
    expect(getState().currentGame?.isManual).toBe(true)
  })

  it('clears game when not monitoring', () => {
    getState().setStatus({
      isMonitoring: true,
      currentGame: {
        gameName: 'Valorant',
        pid: 1234,
        detectedAt: '2026-01-31T10:00:00Z',
        exePath: null,
        icon: null,
        isManual: false,
      },
      isManualMode: false,
      currentSessionId: 42,
    })

    getState().setStatus({
      isMonitoring: false,
      currentGame: null,
      isManualMode: false,
      currentSessionId: null,
    })

    expect(getState().isMonitoring).toBe(false)
    expect(getState().currentGame).toBeNull()
    expect(getState().currentSessionId).toBeNull()
  })
})

describe('reset', () => {
  it('resets to initial state', () => {
    getState().setStatus({
      isMonitoring: true,
      currentGame: {
        gameName: 'Valorant',
        pid: 1234,
        detectedAt: '2026-01-31T10:00:00Z',
        exePath: null,
        icon: null,
        isManual: false,
      },
      isManualMode: false,
      currentSessionId: 42,
    })

    getState().reset()

    expect(getState().isMonitoring).toBe(false)
    expect(getState().currentGame).toBeNull()
    expect(getState().isManualMode).toBe(false)
    expect(getState().currentSessionId).toBeNull()
  })
})

describe('selectLiveState', () => {
  const game = {
    gameName: 'Valorant',
    pid: 1234,
    detectedAt: '2026-01-31T10:00:00Z',
    exePath: null,
    icon: null,
    isManual: false,
  }

  it('is idle while stopped or without a game', () => {
    expect(selectLiveState({ isMonitoring: false, currentGame: null }, 'waiting')).toBe('idle')
    expect(selectLiveState({ isMonitoring: false, currentGame: game }, 'live')).toBe('idle')
    expect(selectLiveState({ isMonitoring: true, currentGame: null }, 'waiting')).toBe('idle')
  })

  it('is live only while the backend follows a match', () => {
    const open = { isMonitoring: true, currentGame: game }
    expect(selectLiveState(open, 'waiting')).toBe('measuring')
    expect(selectLiveState(open, 'measuring')).toBe('measuring')
    expect(selectLiveState(open, 'live')).toBe('live')
    expect(selectLiveState(open, 'frozen')).toBe('stale')
  })

  it('freezes when the capture service stops answering during a game', () => {
    expect(selectLiveState({ isMonitoring: true, currentGame: game }, 'live', false)).toBe('stale')
    expect(selectLiveState({ isMonitoring: true, currentGame: null }, 'live', false)).toBe('idle')
  })
})
