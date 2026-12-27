import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'

export function MiniIconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="text-ink-subtle"
    >
      {children}
    </Button>
  )
}
