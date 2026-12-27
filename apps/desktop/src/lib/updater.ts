import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { create, type StoreApi } from 'zustand'

import * as m from '@/paraglide/messages'
import { announceUpdate } from '@/lib/tauri'
import { useMonitoringStore } from '@/stores/monitoring-store'
import { useTraceStore } from '@/stores/trace-store'

export const STARTUP_GRACE_MS = 30_000
export const POST_MATCH_SETTLE_MS = 5_000
export const POST_MATCH_TRACE_CAP_MS = 5 * 60_000
export const RECHECK_MS = 6 * 3_600_000
export const RETRY_MS = 10 * 60_000
export const UPDATE_PAGE = 'update'

type UpdateStore = {
  pending: Update | null
  checkedAt: string | null
}

export const useUpdateStore = create<UpdateStore>(() => ({ pending: null, checkedAt: null }))

let watching = false
let offered: Update | null = null

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function waitUntil<T>(store: StoreApi<T>, isDone: (state: T) => boolean): Promise<void> {
  return new Promise(resolve => {
    if (isDone(store.getState())) return resolve()
    const unsubscribe = store.subscribe(state => {
      if (!isDone(state)) return
      unsubscribe()
      resolve()
    })
  })
}

async function waitForMatchEnd() {
  while (useMonitoringStore.getState().currentGame) {
    await waitUntil(useMonitoringStore, s => !s.currentGame)
    await Promise.race([
      sleep(POST_MATCH_SETTLE_MS).then(() => waitUntil(useTraceStore, s => !s.isRunning)),
      sleep(POST_MATCH_TRACE_CAP_MS),
    ])
  }
}

async function checkNow(): Promise<Update | null> {
  const update = await check()
  useUpdateStore.setState({ checkedAt: new Date().toISOString() })
  return update
}

function promptForUpdate(update: Update) {
  offered = update
  useUpdateStore.setState({ pending: update })
}

export function reopenUpdate() {
  if (offered) useUpdateStore.setState({ pending: offered })
}

async function announce({ version }: Update) {
  try {
    await announceUpdate(m.updater_title({ version }), m.updater_notice_body())
  } catch (e) {
    console.warn('Could not announce the update:', e)
  }
}

export function dismissUpdate() {
  useUpdateStore.setState({ pending: null })
}

export async function installUpdate(): Promise<void> {
  const update = useUpdateStore.getState().pending
  if (!update) return
  await update.downloadAndInstall()
  await relaunch()
}

export async function checkForAppUpdates(): Promise<boolean> {
  const update = await checkNow()
  if (!update) return false
  promptForUpdate(update)
  return true
}

async function offerNewVersion(ready: Promise<void>): Promise<void> {
  const update = await checkNow()
  if (!update) return
  await ready
  await waitForMatchEnd()
  if (offered?.version === update.version) return
  promptForUpdate(update)
  await announce(update)
}

export async function watchForAppUpdates(): Promise<void> {
  if (watching) return
  watching = true
  const ready = sleep(STARTUP_GRACE_MS)

  for (;;) {
    try {
      await offerNewVersion(ready)
      await sleep(RECHECK_MS)
    } catch (e) {
      console.warn('Update check failed:', e)
      await sleep(RETRY_MS)
    }
  }
}

export const RELEASE_NOTES_SHOWN = 8

const RELEASES_URL = 'https://github.com/bruno00o/gameroute/releases/tag/v'
const COMMIT_REFS = /\s*\((?:\[[^\]]*\]\([^)]*\)(?:,\s*)?)+\)/g
const BARE_HASH = /\s*\(\s*[0-9a-f]{7,40}\s*\)/gi
const CLOSES = /,?\s+closes\s+.*$/i
const SCOPE = /^\*\*[^*]+:\*\*\s*/
const MARKDOWN_LINK = /\[([^\]]+)\]\([^)]*\)/g
const BARE_URL = /\s*<?https?:\/\/\S+>?/g
const SECTION = /^#{3,}\s+(.*)$/
const KEPT_SECTIONS = /^(features|bug fixes)$/i

export function releaseUrl(version: string): string {
  return `${RELEASES_URL}${version.replace(/^v/, '')}`
}

function plainNote(markdown: string): string {
  const text = markdown
    .replace(COMMIT_REFS, '')
    .replace(BARE_HASH, '')
    .replace(CLOSES, '')
    .replace(SCOPE, '')
    .replace(MARKDOWN_LINK, '$1')
    .replace(BARE_URL, '')
    .replace(/\*\*|__|`/g, '')
    .trim()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function releaseNotes(body: string | undefined): string[] {
  const lines = (body ?? '').split(/\r?\n/).map(line => line.trim())
  const sectioned = lines.some(line => SECTION.test(line))
  let keep = !sectioned
  const items: string[] = []
  for (const line of lines) {
    const section = SECTION.exec(line)
    if (section) keep = KEPT_SECTIONS.test(section[1].trim())
    else if (keep) {
      const item = /^[*-]\s+(.+)$/.exec(line)?.[1]
      if (item) items.push(item)
    }
  }
  const notes =
    items.length > 0 || sectioned ? items : lines.filter(line => line && !line.startsWith('#'))
  return notes.map(plainNote).filter(Boolean)
}
