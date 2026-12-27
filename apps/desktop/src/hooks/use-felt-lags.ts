import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import * as m from '@/paraglide/messages'
import { addFeltLag, removeFeltLag } from '@/lib/tauri'

export function useFeltLags(sessionId: number) {
  const queryClient = useQueryClient()
  const options = {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['session', sessionId, 'recap'] }),
    onError: () => toast.error(m.felt_lag_failed()),
  }
  const add = useMutation({
    mutationFn: (feltAt: string) => addFeltLag(sessionId, feltAt, false),
    ...options,
  })
  const remove = useMutation({ mutationFn: removeFeltLag, ...options })

  return {
    addLag: (feltAt: string) => add.mutate(feltAt),
    removeLag: (id: number) => remove.mutate(id),
  }
}
