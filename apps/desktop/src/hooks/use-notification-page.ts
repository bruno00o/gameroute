import { useEffect } from 'react'
import { useRouter } from '@tanstack/react-router'

import { onNotificationOpened } from '@/lib/tauri'
import { reopenUpdate, UPDATE_PAGE } from '@/lib/updater'

export function useNotificationPage() {
  const router = useRouter()

  useEffect(() => {
    const unlisten = onNotificationOpened(page => {
      if (page === UPDATE_PAGE) reopenUpdate()
      else router.history.push(page)
    })
    return () => {
      unlisten.then(off => off()).catch(() => {})
    }
  }, [router])
}
