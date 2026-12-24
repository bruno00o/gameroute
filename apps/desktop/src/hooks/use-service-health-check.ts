import { useQuery } from '@tanstack/react-query'
import { checkCaptureServiceStatus } from '@/lib/tauri'

const RUNNING_CHECK_MS = 60_000
const DOWN_CHECK_MS = 10_000

export function useServiceHealthCheck() {
  const { data, isLoading } = useQuery({
    queryKey: ['capture-service-status'],
    queryFn: checkCaptureServiceStatus,
    staleTime: RUNNING_CHECK_MS,
    refetchOnWindowFocus: true,
    refetchInterval: query => (query.state.data?.running ? RUNNING_CHECK_MS : DOWN_CHECK_MS),
  })

  return {
    isServiceRunning: data?.running ?? true,
    isLoading,
  }
}
