import { create } from 'zustand'
import type { LiveState } from '@/lib/live-state'
import { badgeStates } from '@/lib/mini'
import type { DetectedGame, LiveStatus, MonitoringStatusResponse } from '@/types/backend'

type MonitoringStore = {
  isMonitoring: boolean
  currentGame: DetectedGame | null
  isManualMode: boolean
  currentSessionId: number | null
  setStatus: (status: MonitoringStatusResponse) => void
  reset: () => void
}

export const useMonitoringStore = create<MonitoringStore>(set => ({
  isMonitoring: false,
  currentGame: null,
  isManualMode: false,
  currentSessionId: null,
  setStatus: status =>
    set({
      isMonitoring: status.isMonitoring,
      currentGame: status.currentGame,
      isManualMode: status.isManualMode,
      currentSessionId: status.currentSessionId,
    }),
  reset: () =>
    set({
      isMonitoring: false,
      currentGame: null,
      isManualMode: false,
      currentSessionId: null,
    }),
}))

export function selectLiveState(
  state: Pick<MonitoringStore, 'isMonitoring' | 'currentGame'>,
  match: LiveStatus['state'],
  isServiceRunning = true
): LiveState {
  if (!state.isMonitoring || !state.currentGame) return 'idle'
  if (!isServiceRunning) return 'stale'
  return badgeStates[match]
}
