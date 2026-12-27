import { useId, useState } from 'react'

import * as m from '@/paraglide/messages'
import type { FeltLagReview, MatchRecap } from '@/types/backend'
import { formatClock } from '@/lib/format'
import { lagAnswer } from '@/lib/felt-lag'
import { Button } from '@/components/ui/button'
import { Panel } from '@/components/panel'
import { MatchTimeline, type TimelineMarker } from '@/components/session/match-timeline'
import { SeverityGlyph } from '@/components/status/severity-glyph'

export type FeltLagActions = {
  onAddLag: (feltAt: string) => void
  onRemoveLag: (id: number) => void
}

type FeltLagsProps = Partial<FeltLagActions> & {
  recap: MatchRecap
  game: string
  network: string | null
  timeline?: boolean
}

function focusOnMount(input: HTMLInputElement | null) {
  input?.focus()
}

function momentAt(recap: MatchRecap, minutes: number): string {
  const offset = Math.min(minutes * 60, recap.durationSecs)
  return new Date(Date.parse(recap.startedAt) + offset * 1000).toISOString()
}

function markerAt(recap: MatchRecap, feltAt: string): TimelineMarker {
  return {
    offsetSecs: (Date.parse(feltAt) - Date.parse(recap.startedAt)) / 1000,
    label: m.felt_lag_marker({ time: formatClock(feltAt) }),
  }
}

function LagReview({
  review,
  game,
  network,
  onRemoveLag,
}: Pick<FeltLagsProps, 'game' | 'network' | 'onRemoveLag'> & { review: FeltLagReview }) {
  const { title, body, lines } = lagAnswer(review, { game, network })

  return (
    <li
      data-slot="felt-lag"
      className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 border-t pt-4"
    >
      <div className="flex min-w-0 flex-[1_1_320px] flex-col items-start gap-1">
        <h3 className="text-heading text-foreground">{title}</h3>
        <p className="text-ui text-muted-foreground max-w-[60ch] text-pretty">{body}</p>
        {onRemoveLag && (
          <Button
            size="sm"
            variant="ghost"
            className="-ml-2.5"
            aria-label={m.felt_lag_remove_label({ time: formatClock(review.feltAt) })}
            onClick={() => onRemoveLag(review.id)}
          >
            {m.felt_lag_remove()}
          </Button>
        )}
      </div>
      {lines.length > 0 && (
        <dl className="text-ui grid flex-[1_1_320px] grid-cols-[auto_auto_1fr] items-center gap-x-3 gap-y-1.5">
          {lines.map(line => (
            <div key={line.key} className="contents">
              <SeverityGlyph status={line.status} size={10} />
              <dt className="text-foreground font-semibold">{line.name}</dt>
              <dd className="text-muted-foreground">{line.text}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
}

function FeltLags({ recap, game, network, timeline = true, onAddLag, onRemoveLag }: FeltLagsProps) {
  const pickerId = useId()
  const lastMinute = Math.max(1, Math.floor(recap.durationSecs / 60))
  const [minutes, setMinutes] = useState<number | null>(null)
  const picked = minutes == null ? null : momentAt(recap, minutes)
  const markers = picked
    ? [markerAt(recap, picked)]
    : recap.feltLags.map(lag => markerAt(recap, lag.feltAt))

  const check = () => {
    if (picked) onAddLag?.(picked)
    setMinutes(null)
  }

  return (
    <Panel label={timeline ? m.plain_timeline() : m.felt_lag_label()}>
      <div className="flex flex-col gap-4">
        {timeline && (
          <MatchTimeline
            cells={recap.cells}
            bucketSecs={recap.bucketSecs}
            durationSecs={recap.durationSecs}
            latency={false}
            markers={markers}
          />
        )}
        {recap.feltLags.length > 0 && (
          <ul className="flex flex-col gap-4">
            {recap.feltLags.map(review => (
              <LagReview
                key={review.id}
                review={review}
                game={game}
                network={network}
                onRemoveLag={onRemoveLag}
              />
            ))}
          </ul>
        )}
        {onAddLag &&
          (picked && minutes != null ? (
            <div
              data-slot="lag-picker"
              className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t pt-4"
            >
              <label htmlFor={pickerId} className="text-ui text-foreground font-semibold">
                {m.felt_lag_pick()}
              </label>
              <input
                id={pickerId}
                type="range"
                min={0}
                max={lastMinute}
                step={1}
                value={minutes}
                ref={focusOnMount}
                aria-valuetext={m.felt_lag_around({ time: formatClock(picked) })}
                onChange={event => setMinutes(Number(event.target.value))}
                className="accent-foreground h-6 min-w-0 flex-[1_1_240px] cursor-pointer"
              />
              <output
                htmlFor={pickerId}
                className="text-ui text-foreground min-w-[9ch] tabular-nums"
              >
                {m.felt_lag_around({ time: formatClock(picked) })}
              </output>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => setMinutes(null)}>
                  {m.felt_lag_cancel()}
                </Button>
                <Button size="sm" variant="primary" onClick={check}>
                  {m.felt_lag_check()}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t pt-4">
              <p className="text-ui text-muted-foreground">
                {recap.feltLags.length > 0 ? m.felt_lag_hint_more() : m.felt_lag_hint()}
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setMinutes(Math.round(lastMinute / 2))}
              >
                {m.felt_lag_button()}
              </Button>
            </div>
          ))}
      </div>
    </Panel>
  )
}

export { FeltLags }
