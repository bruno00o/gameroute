import * as m from '@/paraglide/messages'

const NEW_ISSUE_URL = 'https://github.com/bruno00o/gameroute/issues/new'

export function reportProblemUrl(version: string): string {
  const body = [
    m.problem_report_what(),
    '',
    '',
    m.problem_report_when(),
    '',
    '',
    m.problem_report_version({ version }),
  ].join('\n')
  return `${NEW_ISSUE_URL}?${new URLSearchParams({ body })}`
}
