import { RiPictureInPicture2Line } from '@remixicon/react'

import * as m from '@/paraglide/messages'
import { useShowMiniWindow } from '@/hooks/use-show-mini-window'
import { Button } from '@/components/ui/button'

export function MiniWindowButton() {
  const show = useShowMiniWindow()

  return (
    <Button
      size="sm"
      title={m.settings_mini_show()}
      loading={show.isPending}
      onClick={() => show.mutate()}
    >
      <RiPictureInPicture2Line data-icon="inline-start" />
      {m.settings_mini_title()}
    </Button>
  )
}
