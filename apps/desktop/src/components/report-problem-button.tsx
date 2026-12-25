import { getVersion } from '@tauri-apps/api/app'
import { toast } from 'sonner'

import * as m from '@/paraglide/messages'
import { reportProblemUrl } from '@/lib/report-problem'
import { openExternalUrl } from '@/lib/tauri'
import { Button, type ButtonProps } from '@/components/ui/button'

async function openReportPage() {
  try {
    await openExternalUrl(reportProblemUrl(await getVersion()))
  } catch {
    toast.error(m.problem_report_error())
  }
}

function ReportProblemButton({ variant }: Pick<ButtonProps, 'variant'>) {
  return (
    <Button size="sm" variant={variant} onClick={openReportPage}>
      {m.problem_report_button()}
    </Button>
  )
}

export { ReportProblemButton }
