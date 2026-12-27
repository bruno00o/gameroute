// ===== ASN =====
export type AsnInfo = {
  asn: string | null
  isp: string | null
  org: string | null
}

export type GeoLocation = {
  lat: number | null
  lon: number | null
  city: string | null
  country: string | null
}

export type ResolvedIpData = {
  ip: string
  asnInfo: AsnInfo
  geo: GeoLocation
}

export type HostnameEntry = {
  ip: string
  hostname: string | null
}

// ===== Severity =====
export type Severity = 'ok' | 'watch' | 'degraded' | 'critical' | 'unmeasured'

export type SeverityThreshold = {
  lossPct: number
  jitterMs: number
  overBaselineMs: number
  rttMs: number
}

export type SeverityThresholds = {
  watch: SeverityThreshold
  degraded: SeverityThreshold
  critical: SeverityThreshold
}

// ===== Sessions =====
export type Session = {
  id: number
  gameName: string
  startedAt: string
  endedAt: string | null
}

export type MatchTrouble = {
  affected: number
  singlePlace: boolean
  cause: IncidentCause | null
  zone: FaultZone | null
  operator: string | null
}

export type MatchSummary = {
  matchCount: number
  measuredCount: number
  medianPingMs: number | null
  medianPingAtLeast: boolean
  medianPingByGame: boolean
  status: Severity | null
  trouble: MatchTrouble | null
}

export type SessionListItem = MatchSummary & {
  id: number
  gameName: string
  startedAt: string
  endedAt: string | null
  endEstimated: boolean
  uniqueIpCount: number
  tracerouteCount: number
}

export type SessionListFilter = {
  search?: string
  game?: string
  toReview?: boolean
}

export type SessionListPage = {
  items: SessionListItem[]
  total: number
  recorded: number
  firstStartedAt: string | null
  games: SessionGame[]
}

export type SessionGame = {
  name: string
  sessionCount: number
}

export type SessionDetail = {
  id: number
  gameName: string
  startedAt: string
  endedAt: string | null
  ipPeriods: IpPeriod[]
  ipSummaries: IpPeriodSummary[]
  traceroutes: TracerouteWithHops[]
  canRetryTraces: boolean
}

export type DbHop = {
  id: number
  tracerouteId: number
  hopNumber: number
  ip: string | null
  hostname: string | null
  latencyMin: number | null
  latencyAvg: number | null
  latencyMax: number | null
  packetLoss: number | null
  isProblemHop: boolean
  source: string | null
  lossStatus: Severity | null
}

// ===== IP Periods =====
export type FlowKind = 'game' | 'voice' | 'other'

export type IpPeriod = {
  id: number
  sessionId: number
  ip: string
  protocol: string
  port: number
  startedAt: string
  endedAt: string
  packetCount: number
  isGameServer: boolean
  flowKind: FlowKind | null
}

export type IpPeriodSummary = {
  ip: string
  protocol: string
  port: number
  totalDurationSecs: number
  totalPacketCount: number
  periodCount: number
  firstSeenAt: string
  lastSeenAt: string
  isGameServer: boolean
  flowKind: FlowKind | null
}

// ===== Matches =====
export type FlowOperator = {
  asn: number | null
  name: string | null
  city: string | null
  country: string | null
}

export type TraceMeasure = {
  tracerouteId: number
  startedAt: string
  completedAt: string | null
  offsetSecs: number
  measuredHop: number | null
  atDestination: boolean
  pingMs: number | null
  lossPct: number | null
  jitterMs: number | null
  usual: UsualPing | null
}

export type GameMeasure = {
  measuredAt: string
  sampleCount: number
  pingMs: number
  jitterMs: number | null
  lossPct: number | null
  packetsLost: number
  usual: UsualPing | null
}

export type RegionPing = {
  region: string
  pingMs: number
}

export type RegionPings = {
  measuredAt: string
  pings: RegionPing[]
}

export type MeasuredFlow = {
  periodId: number
  ip: string
  protocol: string
  port: number
  startedAt: string
  endedAt: string
  durationSecs: number
  packetCount: number
  operator: FlowOperator | null
  trace: TraceMeasure | null
  game: GameMeasure | null
  regionPings: RegionPings | null
  access: AccessMeasure | null
  regionEstimate: RegionEstimate | null
  liveLossPct: number | null
  incidents: MatchIncident[]
  status: Severity
}

export type SessionMatch = MeasuredFlow & {
  number: number
  voice: MeasuredFlow | null
}

// ===== Traceroute Records =====
export type TracerouteRecord = {
  id: number
  sessionId: number
  targetIp: string
  startedAt: string
  completedAt: string | null
  problemHopIndex: number | null
  tracerouteMethod: string | null
}

export type TracerouteWithHops = {
  id: number
  sessionId: number
  targetIp: string
  startedAt: string
  completedAt: string | null
  problemHopIndex: number | null
  tracerouteMethod: string | null
  hops: DbHop[]
  status: Severity
  route: OperatorRoute | null
}

// ===== Route by operator =====
export type RouteZone = 'home' | 'isp' | 'transit' | 'service'

export type RouteSegment = {
  zone: RouteZone
  asn: number | null
  name: string | null
  firstHop: number
  lastHop: number
  hops: number
  silentHops: number
  addedMs: number
  status: Severity | null
}

export type OperatorRoute = {
  segments: RouteSegment[]
  lastRespondingHop: number
  totalMs: number
  destinationSilent: boolean
  destinationAsn: number | null
  destinationName: string | null
}

// ===== Game Library =====
export type GameProfile = {
  operator: string
  asn: number | null
  udpPorts: [number, number] | null
  voiceSeparate: boolean
  relay: boolean
}

export type GameListItem = {
  id: number
  name: string
  executableName: string
  source: string
  iconUrl: string | null
  monitored: boolean
  lastPlayedAt: string | null
  profile: GameProfile | null
}

export type ScanResult = {
  gamesFound: number
  gamesAdded: number
  gamesUpdated: number
}

// ===== Game / Monitoring =====
export type DetectedGame = {
  gameName: string
  pid: number
  detectedAt: string
  exePath: string | null
  icon: string | null
  isManual: boolean
}

export type RunningProcess = {
  pid: number
  name: string
  path: string | null
}

export type RunningApp = {
  name: string
  pid: number
  processCount: number
  path: string | null
  udpSockets: number
}

export type MonitoringStatusResponse = {
  isMonitoring: boolean
  currentGame: DetectedGame | null
  isManualMode: boolean
  currentSessionId: number | null
}

// ===== Server IP =====
export type TracedServerIp = {
  currentPeriodId: number | null
  serverIp: string
  firstSeenAt: string
  totalPacketCount: number
}

// ===== Connection =====
export type CapturedConnection = {
  remoteIp: string
  remotePort: number
  protocol: string
  capturedAt: string
  packetCount: number | null
}

// ===== Hop (runtime, live traceroute) =====
export type HopResult = {
  hopNumber: number
  ip: string | null
  hostname: string | null
  rttProbes: (number | null)[]
  rttMin: number | null
  rttAvg: number | null
  rttMax: number | null
  timeoutCount: number
  probeCount: number
  responded: boolean
}

// ===== IP Metadata =====
export type IpMetadata = {
  ip: string
  asn: string | null
  isp: string | null
  org: string | null
  country: string | null
  city: string | null
  lat: number | null
  lon: number | null
  resolvedAt: string
}

export type IpMetadataCacheStats = {
  memoryEntries: number
  sqliteEntries: number
  entriesWithAsn: number
  entriesWithGeo: number
  oldestEntry: string | null
}

export type PruneCacheResult = {
  entriesDeleted: number
}

// ===== Settings =====
export type RecapMode = 'always' | 'changed' | 'never'

export type AlertSettings = {
  criticalAlert: boolean
  doNotDisturb: boolean
  recap: RecapMode
  sessionRecap: RecapMode
}

export type AppSettings = {
  minimizeToTray: boolean
  sessionRetentionDays: number | null
  locale: string | null
  alerts: AlertSettings
}

export type StorageStats = {
  databaseBytes: number
  sessionCount: number
  addressCount: number
  geoliteBuiltAt: string | null
}

// ===== Events Payloads =====
export type GameEndedEvent = {
  gameName: string
  sessionId: number | null
  serverIps: TracedServerIp[]
  sessionDuration: number
  serverIpCount: number
}

export type ServerIpCapturedEvent = {
  ip: string
  port: number
  protocol: string
  capturedAt: string
  packetCount: number | null
}

export type TracedTarget = {
  ip: string
  kind: FlowKind | null
  protocol: string
  port: number
}

export type TracerouteStartedEvent = {
  serverIpCount: number
  serverIps: string[]
  targets: TracedTarget[]
  startedAt: string
}

export type TracerouteProgressEvent = {
  currentIp: string
  currentIndex: number
  totalCount: number
  progress: number
}

export type TracerouteHopEvent = {
  serverIpIndex: number
  targetIp: string
  hopNumber: number
  ip: string | null
  hostname: string | null
  rttMs: number | null
  rttMin: number | null
  rttMax: number | null
  packetLoss: number
  timeout: boolean
}

export type TracerouteServerIpCompleteEvent = {
  index: number
  targetIp: string
  success: boolean
  status: Severity
  hops: DbHop[]
  route: OperatorRoute | null
}

export type TracerouteAllCompleteEvent = {
  totalCount: number
  successful: number
  failed: number
  completedAt: string
}

// ===== Network =====
export type RecurringProblemHop = {
  ip: string
  asn: string | null
  isp: string | null
  occurrenceCount: number
  avgLatency: number | null
  avgPacketLoss: number | null
  isGameServerRoute: boolean
}

export type NetworkOverviewStats = {
  uniqueServerIps: number
  totalTraceroutes: number
  totalProblemHops: number
  avgLatency: number | null
  status: Severity
}

// ===== Insights =====
export type ServerStability = {
  ip: string
  asn: string | null
  isp: string | null
  country: string | null
  lat: number | null
  lon: number | null
  avgLatency: number | null
  avgPacketLoss: number | null
  tracerouteCount: number
  problemHopRatio: number
  isGameServer: boolean
}

export type PingSource =
  | 'trace'
  | 'game'
  | 'game_region'
  | 'floor'
  | 'region'
  | 'gateway'
  | 'isp_edge'

export type PingBasis = {
  source: PingSource
  atDestination: boolean
  measuredHop: number | null
  measuredAsn: number | null
  serverIp: string | null
}

export type GamePingSample = {
  sessionId: number
  source: PingSource
  measuredAt: string
  peerIp: string | null
  peerPort: number | null
  region: string | null
  rttMs: number | null
  jitterMs: number | null
  packetsLost: number | null
  packetsSent: number | null
}

export type BeaconProvider = 'gamelift' | 'valve_sdr' | 'epic'

export type ProbeProtocol = 'icmp' | 'udp'

export type Beacon = {
  id: string
  provider: BeaconProvider
  region: string
  host: string
  protocol: ProbeProtocol
  port: number | null
  places: string[]
  enabled: boolean
}

export type LiveProbeConfig = {
  enabled: boolean
  floor: boolean
  region: boolean
  zones: boolean
  beacons: Beacon[]
}

export type ProbeTarget = {
  source: PingSource
  address: string
  host: string | null
  protocol: ProbeProtocol
  port: number | null
  ttl: number | null
  serverIp: string | null
  hopIp: string | null
  region: string | null
  provider: BeaconProvider | null
}

export type LiveStats = {
  sent: number
  received: number
  lossPct: number
  medianMs: number | null
  jitterMs: number | null
}

export type LiveProbeSample = ProbeTarget & {
  sessionId: number
  measuredAt: string
  rttMs: number | null
  replyIp: string | null
  atDestination: boolean
  recent: LiveStats
}

export type LiveTrack = {
  target: ProbeTarget
  samples: LiveProbeSample[]
  stats: LiveStats
}

export type LiveProbeState = {
  sessionId: number | null
  packetsSent: number
  floor: LiveTrack | null
  region: LiveTrack | null
  gateway: LiveTrack | null
  ispEdge: LiveTrack | null
}

export type LiveSpan = {
  startedAt: string
  endedAt: string
  sliceCount: number
  sent: number
  received: number
  lossPct: number | null
  pingMs: number | null
  minMs: number | null
  maxMs: number | null
  jitterMs: number | null
}

export type AccessMeasure = LiveSpan & {
  basis: PingBasis
  hopIp: string | null
}

export type RegionEstimate = LiveSpan & {
  region: string
  provider: BeaconProvider | null
  host: string | null
}

// ===== Live status =====
export type LiveState = 'waiting' | 'measuring' | 'live' | 'frozen'

export type FrozenReason = 'no_samples' | 'capture_service'

export type LivePoint = 'gateway' | 'isp_edge' | 'floor' | 'game'

export type LiveReading = {
  point: LivePoint
  basis: PingBasis
  atLeast: boolean
  zone: RouteZone | null
  hop: number | null
  hopIp: string | null
  asn: number | null
  operator: string | null
  medianMs: number | null
  usual: UsualPing
  traceMs: number | null
  jitterMs: number | null
  lossPct: number | null
  lossFloorPct: number | null
  lost: number
  sent: number
  sampleCount: number
  status: Severity
  cause: IncidentCause | null
  lastSampleAt: string
  fresh: boolean
}

export type FaultZone =
  | 'home'
  | 'isp'
  | 'transit'
  | 'service'
  | 'after_isp'
  | 'not_home'
  | 'unlocated'

export type LiveFault = {
  zone: FaultZone
  zones: RouteZone[]
  cause: IncidentCause
  afterPoint: LivePoint | null
  afterHop: number | null
  atPoint: LivePoint
  atHop: number | null
  asn: number | null
  operator: string | null
}

export type ZoneVerdict = 'clear' | 'fault' | 'suspect' | 'masked' | 'unmeasured'

export type ZoneEvidence = {
  zone: RouteZone
  verdict: ZoneVerdict
  status: Severity
  point: LivePoint | null
  firstHop: number | null
  lastHop: number | null
  asn: number | null
  operator: string | null
  silent: boolean
}

export type LiveRegion = {
  region: string | null
  provider: BeaconProvider | null
  host: string | null
  medianMs: number | null
  sent: number
  received: number
}

export type LiveStatus = {
  sessionId: number
  gameName: string
  state: LiveState
  stateSince: string
  frozenReason: FrozenReason | null
  serverIp: string | null
  serverPort: number | null
  matchStartedAt: string | null
  lastSampleAt: string | null
  status: Severity
  statusSince: string | null
  cause: IncidentCause | null
  primary: LiveReading | null
  points: LiveReading[]
  zones: ZoneEvidence[]
  fault: LiveFault | null
  region: LiveRegion | null
  updatedAt: string
}

export type MatchIncident = {
  id: number
  sessionId: number
  serverIp: string
  serverPort: number
  matchStartedAt: string
  startedAt: string
  endedAt: string | null
  status: Severity
  cause: IncidentCause | null
  basis: PingBasis
  atLeast: boolean
  pingMs: number | null
  usualMs: number | null
  lossPct: number | null
  jitterMs: number | null
  zone: FaultZone | null
  afterHop: number | null
  atHop: number | null
  asn: number | null
  operator: string | null
}

export type RecentPing = {
  medianMs: number
  lossPct: number
  sampleCount: number
}

export type UsualPing = {
  medianMs: number | null
  sampleCount: number
}

export type IncidentCause = 'latency' | 'loss' | 'jitter'

export type ServerIncident = {
  sessionId: number
  matchNumber: number
  startedAt: string
  measuredAt: string
  status: Severity
  cause: IncidentCause
  basis: PingBasis
  pingMs: number | null
  usual: UsualPing
  lossPct: number
  jitterMs: number | null
  zone: FaultZone | null
  operator: string | null
}

export type ServerSummaryItem = {
  gameName: string
  asn: number | null
  operator: string | null
  city: string | null
  ips: string[]
  matchCount: number
  measuredCount: number
  lastPlayedAt: string
  basis: PingBasis | null
  recent: RecentPing | null
  usual: UsualPing
  status: Severity | null
  cause: IncidentCause | null
  lastIncident: ServerIncident | null
  troubledCount: number
  worstIncident: ServerIncident | null
}

export type ServerSummary = {
  since: string
  recentDays: number
  usualMaxSamples: number
  usualMinSamples: number
  servers: ServerSummaryItem[]
}

export type WeekHourCell = {
  weekday: number
  hour: number
  matchCount: number
  sampleCount: number
  comparedCount: number
  source: PingSource | null
  atLeast: boolean
  medianMs: number | null
  usualMs: number | null
  overUsualMs: number | null
  lossPct: number | null
  status: Severity
}

export type WeekHourGame = {
  gameName: string
  matchCount: number
  firstPlayedAt: string
  lastPlayedAt: string
  cells: WeekHourCell[]
}

export type WeekHourGrid = {
  since: string
  slotHours: number
  usualMinSamples: number
  games: WeekHourGame[]
}

export type RouteOperator = {
  asn: number | null
  name: string | null
}

export type LatestRouteTrace = {
  tracerouteId: number
  sessionId: number
  matchNumber: number
  startedAt: string
  targetIp: string
  hops: DbHop[]
}

export type RouteGamePing = {
  medianMs: number
  matchCount: number
  deducedMs: number | null
}

export type UsualRoute = {
  gameName: string
  route: OperatorRoute
  traceCount: number
  totalTraces: number
  persistentLoss: number | null
  gamePing: RouteGamePing | null
  latest: LatestRouteTrace
}

export type RouteChange = {
  gameName: string
  startedAt: string
  endedAt: string
  sessionId: number
  matchNumber: number
  traceCount: number
  path: RouteOperator[]
  via: RouteOperator[]
  insteadOf: RouteOperator[]
  totalMs: number
  usualTotalMs: number
  lossPct: number
  returned: boolean
}

// ===== Mini window =====
export type MiniState = {
  open: boolean
  collapsed: boolean
  alwaysOnTop: boolean
}

// ===== Service =====
export type ServiceStatus = {
  running: boolean
  error: string | null
}

// ===== Error types =====
export type MonitoringError = {
  code: string
  message: string
}

export type AsnCommandError = {
  code: string
  message: string
}

// ===== Match recap =====
export type RecapPeak = {
  value: number
  at: string
}

export type RecapPoint = {
  point: LivePoint
  basis: PingBasis
  atLeast: boolean
  hopIp: string | null
  sampleCount: number
  sent: number
  lost: number
  lossPct: number | null
  pingMs: number | null
  jitterMs: number | null
  jitterPeak: RecapPeak | null
  worst: RecapPeak | null
}

export type TimelineCell = {
  offsetSecs: number
  status: Severity
  pingMs: number | null
}

export type MatchRecap = {
  sessionId: number
  periodId: number
  serverIp: string
  serverPort: number
  startedAt: string
  endedAt: string
  durationSecs: number
  bucketSecs: number
  primary: LivePoint | null
  points: RecapPoint[]
  cells: TimelineCell[]
  incidents: MatchIncident[]
  feltLags: FeltLagReview[]
}

export type FeltLag = {
  id: number
  sessionId: number
  feltAt: string
  precise: boolean
}

export type LagFinding = {
  trace: 'loss' | 'spike' | 'clear' | 'unmeasured'
  at: string | null
}

export type FeltLagReview = {
  id: number
  feltAt: string
  game: LagFinding
  home: LagFinding
  network: LagFinding
  incident: MatchIncident | null
}

// ===== Shared reports =====
export type SharedReportLink = {
  id: string
  url: string
  expiresAt: string
}

export type SharedReport = SharedReportLink & {
  gameName: string
  recipient: string
  createdAt: string
}
