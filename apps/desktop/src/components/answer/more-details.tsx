import { useState, type ReactNode } from 'react'
import { RiArrowDownSLine } from '@remixicon/react'

import * as m from '@/paraglide/messages'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

function MoreDetails({ hint, children }: { hint: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-4">
      <div className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-sm border px-4 py-3">
        <p className="text-body text-muted-foreground">{hint}</p>
        <CollapsibleTrigger render={<Button variant="secondary" />}>
          {open ? m.plain_details_hide() : m.plain_details_show()}
          <RiArrowDownSLine data-icon="inline-end" className={cn(open && 'rotate-180')} />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="flex flex-col gap-4">{children}</CollapsibleContent>
    </Collapsible>
  )
}

export { MoreDetails }
