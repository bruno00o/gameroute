import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import * as m from '@/paraglide/messages'
import { showMiniWindow } from '@/lib/tauri'

export const MINI_STATE_KEY = ['mini-state'] as const

export function useShowMiniWindow() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: showMiniWindow,
    onSuccess: state => queryClient.setQueryData(MINI_STATE_KEY, state),
    onError: () => toast.error(m.settings_mini_show_error()),
  })
}
