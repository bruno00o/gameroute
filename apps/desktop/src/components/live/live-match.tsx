import * as m from '@/paraglide/messages'
import type { LiveStatus, MatchIncident, SessionMatch, TracerouteWithHops } from '@/types/backend'
import {
  ageText,
  frozenAge,
  matchClock,
  readingSeries,
  seriesEnd,
  type LiveSeries,
} from '@/lib/live'
import { matchIncidents, timelineCells, timelineEvents } from '@/lib/live-timeline'
import { liveAnswer, type LivePing } from '@/lib/live-answer'
import { liveVerdict } from '@/lib/live-verdict'
import { flowServerName } from '@/lib/matches'
import { shortOperatorName } from '@/lib/operators'
import { hopCount } from '@/lib/route'
import { AnswerCard } from '@/components/answer/answer-card'
import { MoreDetails } from '@/components/answer/more-details'
import { EmptyState } from '@/components/empty-state'
import { LiveFlows } from '@/components/live/live-flows'
import { LivePoints } from '@/components/live/live-points'
import { LiveReadout } from '@/components/live/live-readout'
import { MatchTimeline } from '@/components/live/match-timeline'
import { Panel } from '@/components/panel'
import { RouteStrip } from '@/components/route/route-strip'
import { TimelineLegend } from '@/components/session/timeline-legend'
import { Verdict } from '@/components/session/verdict'

type LiveMatchProps = {
  status: LiveStatus
  series: LiveSeries
  incidents?: MatchIncident[]
  match?: SessionMatch
  trace?: TracerouteWithHops
  detailed?: boolean
}

function PingFact({ ping }: { ping: LivePing }) {
  return (
    <div data-slot="live-ping" className="flex shrink-0 flex-col gap-0.5 border-l pl-6">
      <p className="text-label text-muted-foreground">{ping.label}</p>
      <p className="text-foreground font-mono text-[34px]/[40px] font-medium tracking-[-0.02em] tabular-nums">
        {ping.value}
      </p>
      {ping.note && <p className="text-label text-muted-foreground">{ping.note}</p>}
    </div>
  )
}

function LiveMatch({
  status,
  series,
  incidents = [],
  match,
  trace,
  detailed = false,
}: LiveMatchProps) {
  const frozen = status.state === 'frozen'
  const measured = status.state === 'live' || frozen
  const points = readingSeries(series, status.primary?.point ?? null)
  const route = trace?.route
  const name =
    (match && flowServerName(match)) ?? shortOperatorName(route?.destinationName) ?? status.gameName
  const verdict = liveVerdict(status)
  const own = matchIncidents(status, incidents)
  const cells = measured ? timelineCells(status, own) : []
  const events = timelineEvents(status, own)
  const clock = matchClock(status)

  const readout = (
    <LiveReadout
      reading={status.primary}
      frozen={frozen}
      points={points}
      end={seriesEnd(status, points)}
      elapsed={clock}
      age={ageText(frozen ? frozenAge(status) : null)}
      region={status.region}
      className="max-w-[420px] flex-[1_1_340px]"
    />
  )

  const panels = (
    <>
      <Panel
        label={m.session_route()}
        title={trace && m.live_route_source({ hops: hopCount(trace.hops.length) })}
      >
        {route && trace ? (
          <RouteStrip route={route} destination={{ name, detail: trace.targetIp }} />
        ) : (
          <EmptyState compact title={m.live_route_pending()} />
        )}
      </Panel>

      {measured && (
        <div className="flex flex-wrap items-start gap-4">
          <LivePoints status={status} frozen={frozen} />
          <LiveFlows status={status} match={match} serverName={name} />
        </div>
      )}

      {cells.length > 0 && (
        <Panel
          data-slot="live-timeline"
          label={m.live_timeline_label()}
          title={timelineTitle(events.length, clock)}
        >
          <MatchTimeline cells={cells} events={events} elapsed={clock} />
        </Panel>
      )}
    </>
  )

  if (!detailed) {
    const answer = liveAnswer(status, own.length)
    return (
      <div data-slot="live-match" className="flex flex-col gap-4">
        {answer && (
          <AnswerCard answer={answer} aside={answer.ping && <PingFact ping={answer.ping} />} />
        )}
        {cells.length > 0 && (
          <Panel label={m.plain_timeline_now()}>
            <MatchTimeline cells={cells} events={[]} elapsed={clock} />
            <div className="text-label text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1">
              <TimelineLegend statuses={cells.map(cell => cell.status)} />
            </div>
          </Panel>
        )}
        <MoreDetails hint={m.plain_details_hint_live()}>
          {readout}
          {panels}
        </MoreDetails>
      </div>
    )
  }

  return (
    <div data-slot="live-match" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
        {readout}
        {verdict && (
          <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-4">
            <Verdict
              status={verdict.status}
              title={verdict.title}
              zone={verdict.zone}
              zones={verdict.zones}
            >
              {verdict.body}
            </Verdict>
            {verdict.advice.length > 0 && (
              <Panel data-slot="live-advice" label={m.live_advice_label()}>
                <ul className="text-ui text-muted-foreground flex max-w-[62ch] list-disc flex-col gap-2 pl-4">
                  {verdict.advice.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        )}
      </div>
      {panels}
    </div>
  )
}

function timelineTitle(count: number, elapsed: string | null): string {
  const params = { elapsed: elapsed ?? '—' }
  if (count === 0) return m.live_timeline_clear(params)
  return count === 1
    ? m.live_timeline_incidents_one({ ...params, count: String(count) })
    : m.live_timeline_incidents_other({ ...params, count: String(count) })
}

export { LiveMatch }
