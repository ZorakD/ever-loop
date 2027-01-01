/** What the server tells the browser. The browser only imports the types of this file. */

export type Role = "manager" | "researcher" | "designer" | "developer" | "tester";
export type AgentColor = "teal" | "pink" | "indigo" | "olive" | "rust" | "slate";
export type Mode = "research" | "explore" | "build" | "content";

export interface Kind {
  agent?: string;
  role: Role | null;
  color?: AgentColor | null;
}

export interface FloorInfo {
  id: string;
  name: string;
  atWork: string[];
}

export interface Person {
  /** "Manager", "Developer", "Developer 2": the name used in the feed. */
  name: string;
  role: Role;
  joinedAt: string;
  state: "working" | "waiting" | "done" | "stopped";
  seconds: number | null;
  costUsd: number | null;
}

/** One message or one step of the team. */
export interface FeedItem {
  /** Order of arrival. Steps of team members can arrive later than they happened. */
  seq: number;
  id: string;
  at: string;
  who: string;
  to?: string;
  text: string;
  /** A single step, such as reading a file. */
  step?: boolean;
  /** Messages worth reading have one. */
  headline?: string;
}

/** Something that was on a team member's computer. */
export interface ScreenItem {
  id: string;
  at: string;
  who: string;
  kind: "picture" | "file" | "command" | "web";
  /** The path of the file or picture, the command, or what was searched or opened. */
  title: string;
}

/** What is in a file or was printed by a command. */
export interface ScreenText {
  /** The file as they left it, or the whole command. Null when only a change to the file is known. */
  text: string | null;
  change?: { from: string; to: string };
  /** What a command printed. Missing while it runs. */
  output?: string;
  failed?: boolean;
}

export interface SessionInfo {
  id: string;
  topic: string;
  title: string;
  mode: Mode;
  running: boolean;
  createdAt: string;
  workedMs: number;
  costUsd: number | null;
  capUsd: number | null;
  /** How long the money lasts at the average pace; null when that is not known. */
  lastsMs: number | null;
  /** How it ended, in words. Empty while it runs. */
  ending: string;
  url: string;
  people: Person[];
}

export interface Money {
  todayUsd: number;
  dailyUsd: number;
  monthUsd: number;
  monthlyUsd: number;
  /** What new sessions may still use, with room for automatic ones. */
  leftTodayUsd: number;
  leftMonthUsd: number;
  /** The most one session may be allowed. */
  sessionUsd: number;
}

export interface ActiveQuest {
  kind: "overdue" | "focus" | "seed";
  kicker: string;
  title: string;
  hint: string;
  cta: string;
  target: "idea-bank" | "pipeline";
  ideaId?: string;
}

export type QuestTier = "main" | "secondary" | "tertiary";
export type QuestPriority = "main" | "secondary";

export type QuestActionKind =
  | "context"
  | "questions"
  | "launch-phase"
  | "view-board"
  | "mark-filmed"
  | "mark-published"
  | "open-postits"
  | "open-pipeline";

export type DeliverableKind = "premise" | "script" | "kit" | "research";

export interface IdeaDeliverable {
  kind: DeliverableKind;
  label: string;
  path: string;
  topic: string;
}

export interface QuestLogEntry {
  id: string;
  tier: QuestTier;
  tierLabel: string;
  title: string;
  objective: string;
  stepNum: number;
  totalSteps: number;
  guide: string;
  cta: string;
  costTag: string;
  action: QuestActionKind;
  ideaId?: string;
  stage?: ContentStage;
  status?: ContentStatus;
  hasContext?: boolean;
  hasQuestions?: boolean;
  overdueLabel?: string;
  /** True on the top entry when >= 2 active piece quests exist, indicating the last mission touched. */
  isMostRecent?: boolean;
  /** Cloud deliverables (/premises/, /scripts/, /kits/, /research/) matched directly to this piece. */
  deliverables?: IdeaDeliverable[];
}

export interface VaultStatus {
  repoSlug: string;
  tokenEnv: string;
  hasToken: boolean;
  /** True on a freshly cloned/formatted PC where `topics/` does not exist yet. */
  needsRestore: boolean;
}

export interface OfficeState {
  timeZone: string;
  /** The research topic. It stays the same while a build or exploring runs beside it. */
  topic: { name: string; title: string; paused: boolean } | null;
  /** Null until there is a first session. */
  session: SessionInfo | null;
  /** New since the last request, or everything when the session is another one. */
  feed: FeedItem[];
  /** The same for what was on their computers. */
  screens: ScreenItem[];
  /** The team as it would be, for an office without a session. */
  team: Array<{ role: Role; name: string }>;
  money: Money | null;
  /** Something the owner should know or do. */
  attention: string | null;
  /** Builds whose plan waits for an answer. */
  waiting: string[];
  canContinue: boolean;
  /** Whether a results repository is connected. */
  publishes: boolean;
  /** Why the numbers may be old, such as no connection. */
  problem: string | null;
  /** Content channels available for 1-click switching in the HUD. */
  channels?: Array<{ id: string; label: string; title?: string }>;
  /** Active quest / next action for the HUD Quest Tracker. */
  quest?: ActiveQuest | null;
  /** Path-of-Exile style multi-tier quest log (Principal, Secundaria, Terciaria) sorted by creator trajectory. */
  quests?: QuestLogEntry[];
  /** Quick counts for the local $0 NPC Studio Guide and global pending Nudge queue. */
  questStats?: { seeds: number; rawSeeds: number; inFocus: number; filmed: number; pendingNudges?: number };
  /** Private GitHub studio vault status for fresh-PC auto-restore and cloud backup. */
  vault?: VaultStatus | null;
}

/** A finished session to watch again. */
export interface Story {
  session: SessionInfo;
  feed: FeedItem[];
  screens: ScreenItem[];
}

export interface SessionRow {
  id: string;
  topic: string;
  createdAt: string;
  running: boolean;
  costUsd: number | null;
  summary: string | null;
  canContinue: boolean;
}

export interface Page {
  title: string;
  /** Markdown, or plain text whose columns line up. */
  kind: "markdown" | "text";
  text: string;
}

export interface IdeaRow {
  id: string;
  title: string;
  score: number;
  facts: string;
  sections: Array<[string, string]>;
  sources: Array<{ title: string; url: string }>;
  mark: { verdict: "more" | "no"; note?: string } | null;
}

export interface BuildRow {
  name: string;
  title: string;
  state: string;
  problem?: string;
}

export interface BuildInfo {
  name: string;
  title: string;
  facts: string;
  sections: Array<[string, string]>;
  plan: string | null;
  /** The team stopped after the plan and needs a yes. */
  needsApproval: boolean;
  running: boolean;
  lastSession: string | null;
}

/** The website of a build, on Vercel. */
export interface PreviewInfo {
  /** Whether there is a key for Vercel. Without one there are no previews. */
  key: boolean;
  /** Where to get one. */
  keyPage: string;
  /** What to call it in .env. */
  keyName: string;
  state: "none" | "uploading" | "building" | "ready" | "failed";
  url: string | null;
  details: string | null;
  madeAt: string | null;
  problem: string | null;
  /** The team has published something newer since. */
  outdated: boolean;
  /** Whether anyone with the link can open it. Null when that is not known. */
  open: boolean | null;
}

/** What has to be true before a session can start. */
export interface Ready {
  team: "setup" | "update" | null;
  running: boolean;
  /** Why results cannot be published, or null. */
  publishing: string | null;
  /** Automatic sessions start again with this topic: up to this much each. */
  scheduledUsd: number | null;
}

export type EnvKeyName = "ANTHROPIC_API_KEY" | "EVERLOOP_GITHUB_TOKEN" | "GEMINI_API_KEY" | "EVERLOOP_VERCEL_TOKEN";

/** Metadata for one local .env setting. Secret values are never returned in full. */
export interface EnvKeyInfo {
  name: EnvKeyName;
  label: string;
  secret: boolean;
  required: boolean;
  about: string;
  placeholder: string;
  helpLabel?: string;
  helpUrl?: string;
  /** Where the active value comes from right now. */
  source: "file" | "shell" | "profile" | "missing";
  /** Whether a value is currently saved in .env. */
  inFile: boolean;
  /** Masked suffix for secrets, plain value for non-secrets, or null when missing. */
  preview: string | null;
}

export type ContentStage = "idea" | "premise" | "script" | "rundown" | "edit" | "published";
export type ContentStatus = "seed" | "pipeline" | "filmed" | "published" | "discarded";
export type PillarId = "curiosity" | "tension" | "zoom" | "pace" | "unexpected" | "personal" | "takeaway" | "vocabulary";
export type PillarState = "pending" | "yes" | "skip";
export type SketchAspect = "16:9" | "9:16";

export interface ContentDates {
  script?: string;
  shoot?: string;
  edit?: string;
  publish?: string;
}

export interface StudioItem {
  id: string;
  title: string;
  note: string;
  group: string;
  /** Channels this idea belongs to (e.g. ["oiga-esto"], ["zorak-d"], both, or [] for "Por definir"). */
  channels?: string[];
  /** Conscious 8-pillar storytelling checklist (included vs intentionally skipped). */
  pillars?: Partial<Record<PillarId, PillarState>>;
  /** Open clarifying questions from the Showrunner/Writer for the creator. */
  questions?: string[];
  /** True when the creator flagged this vague seed to request Showrunner psychologist questions. */
  needsQuestions?: boolean;
  /** Optional parent seed id when one seed branches into multiple videos. */
  parentId?: string;
  status: ContentStatus;
  stage: ContentStage;
  /** Creator-chosen mission tier ("main" = gold Principal, "secondary" = cyan Secundaria). Color never changes when another mission is worked on. */
  priority?: QuestPriority;
  /** True once this idea has received its lightweight 2-line Haiku nudge (angle + trigger question). */
  nudged?: boolean;
  /** Epoch ms when an AI cover/thumbnail sketch was generated for this piece. */
  sketchAt?: number;
  sketchAspect?: SketchAspect;
  sketchPrompt?: string;
  /** Cloud deliverables (/premises/, /scripts/, /kits/, /research/) matched directly to this piece. */
  deliverables?: IdeaDeliverable[];
  dates: ContentDates;
  nextStep?: string;
  discardReason?: string;
  updatedAt: string;
  /** Epoch ms of last creator interaction so recently worked pieces automatically rise to #1. */
  touchedAt?: number;
}

export interface CadenceGoal {
  current: string;
  target: string;
  horizon: string;
  notes?: string;
}

export interface CurationPick {
  title: string;
  channels: string[];
  why: string;
}

export interface CurationUpdate {
  id?: string;
  title: string;
  group?: string;
  channels?: string[];
  note?: string;
  questions?: string[];
  pillars?: Partial<Record<PillarId, PillarState>>;
  reason?: string;
}

export interface CurationBranch {
  fromId?: string;
  title: string;
  group?: string;
  channels?: string[];
  note: string;
  reason?: string;
}

export interface CurationSynergy {
  title: string;
  fromIds?: string[];
  group?: string;
  channels?: string[];
  note: string;
  reason?: string;
}

export interface CurationProposal {
  fingerprint: string;
  generatedAt: string;
  summary: string;
  topPicks: CurationPick[];
  updates: CurationUpdate[];
  branches: CurationBranch[];
  synergies: CurationSynergy[];
}

export interface StudioSuggestion {
  id: string;
  title: string;
  /** 1-2 short sentences pitching the concrete premise/hook in the creator's voice. */
  spark: string;
  /** 1 short line explaining which themes from the Idea Bank + Creator Bible inspired it. */
  inspiredBy: string;
  /** Optional trigger question ready if the creator saves the idea. */
  question?: string;
  group: string;
  channels: string[];
  agentRole: "researcher" | "manager";
  createdAt: string;
}

export interface StudioBoard {
  topic: string;
  cadence: CadenceGoal;
  items: StudioItem[];
  shared?: boolean;
  availableChannels?: Array<{ id: string; label: string }>;
  mobileInboxUrl?: string | null;
  mobileAppUrl?: string | null;
  curation?: CurationProposal | null;
  gcalConnected?: boolean;
  /** Whether newly added seeds automatically receive a lightweight 2-line Haiku spark. */
  autoNudge?: boolean;
  /** Isolated drawer of AI-suggested ideas tailored to Creator Bible + Idea Bank themes (never interrupts active board). */
  suggestions?: StudioSuggestion[];
  /** Recently dismissed suggestion titles so future suggestion batches never repeat them. */
  dismissedSuggestions?: string[];
}

export interface GCalInfo {
  step: "key" | "sign-in" | "api" | "ready";
  connected: boolean;
  signingIn: boolean;
  oneClickAvailable?: boolean;
  project: string | null;
  apiEnableUrl: string | null;
  calendarId: string | null;
  calendarSummary: string | null;
  calendarWebUrl: string | null;
  lastSyncedAt: string | null;
  syncedCount: number;
  problem: string | null;
}

export interface YouTubeMetricRow {
  id: string;
  title: string;
  publishedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
}

export interface YouTubeMetricsInfo {
  step: "key" | "sign-in" | "api" | "ready";
  connected: boolean;
  signingIn: boolean;
  oneClickAvailable: boolean;
  reusingGCalKey: boolean;
  project: string | null;
  apiEnableUrl: string | null;
  channelTitle: string | null;
  channelHandle: string | null;
  learnFromViews: boolean;
  lastSyncedAt: string | null;
  videos: YouTubeMetricRow[];
  problem: string | null;
}

export type AccountTeamGroup = "inUse" | "leftOver" | "elsewhere";

export interface AccountAgentInfo {
  id: string;
  role: Role;
  label: string;
}

export interface AccountTeamInfo {
  topic: string;
  title: string;
  agents: AccountAgentInfo[];
  busy: string | null;
}

export interface AccountTeamsView {
  inUse: AccountTeamInfo[];
  leftOver: AccountTeamInfo[];
  elsewhere: AccountTeamInfo[];
}

export interface TeamMemberConfig {
  role: Role;
  model: string;
  effort: string;
  skills: string[];
  hasBash: boolean;
  suitedGroup: string | null;
}

export interface ModelOption {
  id: string;
  title: string;
  inputPerMTok: number;
  outputPerMTok: number;
  note: string;
}

export interface EffortOption {
  id: string;
  title: string;
  about: string;
}

export interface SkillOption {
  id: string;
  title: string;
  group: string;
  groupLabel: string;
  what: string;
  programs: boolean;
  problem: string | null;
}

export interface SketchView {
  exists: boolean;
  dataUrl: string | null;
  hasKey: boolean;
}

export interface FloorManageRow {
  id: string;
  label: string;
  title: string;
  mode: Mode;
  active: boolean;
  archived: boolean;
}

export interface TeamConfigView {
  topic: string;
  members: TeamMemberConfig[];
  models: ModelOption[];
  efforts: EffortOption[];
  skills: SkillOption[];
}

export interface MasterVaultEnvelope {
  v: 1;
  iter: number;
  salt: string;
  iv: string;
  ct: string;
  updatedAt: string;
}

export interface RemoteAuthStatus {
  hasMasterVault: boolean;
  updatedAt: string | null;
  hasEmailRecovery: boolean;
  emailUpdatedAt: string | null;
  ownerEmail: string;
  repoSlug: string | null;
}
