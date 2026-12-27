import { useEffect } from 'react'
import { useRouter } from '@tanstack/react-router'

import { onNotificationOpened } from '@/lib/tauri'

export function useNotificationPage() {
  const router = useRouter()

  useEffect(() => {
    const unlisten = onNotificationOpened(page => router.history.push(page))
    return () => {
      unlisten.then(off => off()).catch(() => {})
    }
  }, [router])
}
