// Web-side tunables: build-time VITE_ACC_* variables with typed defaults, read in this one place.
import { BUILDER_DEFAULTS, setTunables } from './builderTunables.ts';
const positive = (raw: unknown, fallback: number): number => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// What a person changed on the Settings screen, kept in this browser only; it wins over the build's value.
const OWN_KEY = 'acc-settings';
const own = ((): Record<string, unknown> => { try { return JSON.parse(localStorage.getItem(OWN_KEY) ?? '{}') as Record<string, unknown>; } catch { return {}; } })();

const built = {
  operationPollMs: positive(import.meta.env.VITE_ACC_OPERATION_POLL_MS, 1_500),
  // The conversation column's reading width, and the window width from which the details panel docks beside it.
  sessionReadRem: positive(import.meta.env.VITE_ACC_SESSION_READ_REM, 56),
  sessionDockFromPx: positive(import.meta.env.VITE_ACC_SESSION_DOCK_FROM_PX, 1600),
  sessionPollMs: positive(import.meta.env.VITE_ACC_SESSION_POLL_MS, 3_000),
  // How many timeline items render at once; earlier ones load on request, so a long session stays responsive.
  timelineWindow: positive(import.meta.env.VITE_ACC_TIMELINE_WINDOW, 200),
  resourceCacheEntries: positive(import.meta.env.VITE_ACC_RESOURCE_CACHE_ENTRIES, 24),
  searchDebounceMs: positive(import.meta.env.VITE_ACC_SEARCH_DEBOUNCE_MS, 200),
  clientSuggestions: positive(import.meta.env.VITE_ACC_CLIENT_SUGGESTIONS, 6),
  mapSummaryShared: positive(import.meta.env.VITE_ACC_MAP_SUMMARY_SHARED, 3),
  // The chat model reads an unsent draft only after this pause in typing, and only once it is this long.
  skillRefineDebounceMs: positive(import.meta.env.VITE_ACC_SKILL_REFINE_DEBOUNCE_MS, 1_200),
  skillRefineMinChars: positive(import.meta.env.VITE_ACC_SKILL_REFINE_MIN_CHARS, 24),
  // Auto reads the draft again after this pause in typing; its rules cost nothing, so the pause is short.
  confirmArmMs: positive(import.meta.env.VITE_ACC_CONFIRM_ARM_MS, 8000),
  autoRetryMs: positive(import.meta.env.VITE_ACC_AUTO_RETRY_MS, 3000),
  autoDebounceMs: positive(import.meta.env.VITE_ACC_AUTO_DEBOUNCE_MS, 400),
  homePollMs: positive(import.meta.env.VITE_ACC_HOME_POLL_MS, 5_000),
  kitSpecsShown: positive(import.meta.env.VITE_ACC_KIT_SPECS_SHOWN, 8),
  mapProgressPollMs: positive(import.meta.env.VITE_ACC_MAP_PROGRESS_POLL_MS, 1_000),
  // On the board, how long "g" waits for the letter that picks a view.
  boardChordMs: positive(import.meta.env.VITE_ACC_BOARD_CHORD_MS, 1_500),
  erzaParticlesUrl: import.meta.env.VITE_ACC_ERZA_PARTICLES_URL ?? '/erza/particles.bin',
  erzaStillUrl: import.meta.env.VITE_ACC_ERZA_STILL_URL ?? '/erza/portrait.webp',
  erzaMarkUrl: import.meta.env.VITE_ACC_ERZA_MARK_URL ?? '/erza/mark.webp',
  erzaHairMapsUrl: import.meta.env.VITE_ACC_ERZA_HAIR_MAPS_URL ?? '/erza/hair.png',
  erzaFps: positive(import.meta.env.VITE_ACC_ERZA_FPS, 30),
  // Her hair in the breeze, in portrait pixels at the tips: the steady sway, a gust on top, the wave's period,
  // its length along the strand (share of the scalp-distance range in hair.png), and the mean time between gusts.
  erzaSwayPx: positive(import.meta.env.VITE_ACC_ERZA_SWAY_PX, 22),
  erzaGustPx: positive(import.meta.env.VITE_ACC_ERZA_GUST_PX, 26),
  erzaWaveSeconds: positive(import.meta.env.VITE_ACC_ERZA_WAVE_SECONDS, 6.5),
  erzaWaveLength: positive(import.meta.env.VITE_ACC_ERZA_WAVE_LENGTH, 0.3),
  erzaGustSeconds: positive(import.meta.env.VITE_ACC_ERZA_GUST_SECONDS, 22),
  // After the still image hands over, the motion grows in over this long, so nothing jumps.
  erzaWakeMs: positive(import.meta.env.VITE_ACC_ERZA_WAKE_MS, 2_400),
  erzaAssembleMs: positive(import.meta.env.VITE_ACC_ERZA_ASSEMBLE_MS, 1600),
  // How much of the drawing shows before her particles arrive on first view; it fills in as they gather.
  erzaDrawingFrom: positive(import.meta.env.VITE_ACC_ERZA_DRAWING_FROM, 0.3),
  // Home: how long her line stays beside her, how long she waits idle before an optional line, how long after the last keystroke she still counts as listening, and how many decision cards show before Show more.
  erzaSayMs: positive(import.meta.env.VITE_ACC_ERZA_SAY_MS, 2_800),
  erzaIdleMs: positive(import.meta.env.VITE_ACC_ERZA_IDLE_MS, 8_000),
  erzaTypingMs: positive(import.meta.env.VITE_ACC_ERZA_TYPING_MS, 1_800),
  // Home: the stage (portrait + conversation) stops growing at this width and is centred; its text column grows to the second width.
  homeStageBleedGapPx: positive(import.meta.env.VITE_ACC_HOME_STAGE_BLEED_GAP_PX, 16),
  homeStageMaxPx: positive(import.meta.env.VITE_ACC_HOME_STAGE_MAX_PX, 1320),
  homeColumnMaxPx: positive(import.meta.env.VITE_ACC_HOME_COLUMN_MAX_PX, 800),
  roundsShown: positive(import.meta.env.VITE_ACC_ROUNDS_SHOWN, 6),
  reportPeriods: positive(import.meta.env.VITE_ACC_REPORT_PERIODS, 6),
  homeCardsShown: positive(import.meta.env.VITE_ACC_HOME_CARDS_SHOWN, 3),
  homeRecentSessions: positive(import.meta.env.VITE_ACC_HOME_RECENT_SESSIONS, 2),
  personaInstructionChars: positive(import.meta.env.VITE_ACC_PERSONA_INSTRUCTION_CHARS, 16_000),
  personaItemChars: positive(import.meta.env.VITE_ACC_PERSONA_ITEM_CHARS, 80),
  personaListItems: positive(import.meta.env.VITE_ACC_PERSONA_LIST_ITEMS, 8),
  personaTests: positive(import.meta.env.VITE_ACC_PERSONA_TESTS, 12),
  personaTestChecks: positive(import.meta.env.VITE_ACC_PERSONA_TEST_CHECKS, 6),
  personaTryTurns: positive(import.meta.env.VITE_ACC_PERSONA_TRY_TURNS, 12),
  distinctTitleFrom: positive(import.meta.env.VITE_ACC_DISTINCT_TITLE_FROM, 24),
  railRecentSessions: positive(import.meta.env.VITE_ACC_RAIL_RECENT_SESSIONS, 4),
  attentionShown: positive(import.meta.env.VITE_ACC_ATTENTION_SHOWN, 4),
  // Past this many of one kind, the Inbox folds the rest behind a line that shows only that kind.
  inboxKindShown: positive(import.meta.env.VITE_ACC_INBOX_KIND_SHOWN, 3),
  // How far back the Inbox's Decided log reads Activity.
  decidedAuditRows: positive(import.meta.env.VITE_ACC_DECIDED_AUDIT_ROWS, 500),
  // Within this many pixels of the end, a conversation keeps following new output.
  followSlackPx: positive(import.meta.env.VITE_ACC_FOLLOW_SLACK_PX, 120),
  copiedMs: positive(import.meta.env.VITE_ACC_COPIED_MS, 1_600),
  voiceMaxMs: positive(import.meta.env.VITE_ACC_VOICE_MAX_MS, 120_000),
  // Push-to-talk: a hold shorter than this is a stray press, not speech. Spoken answers are read in pieces of about this many
  // characters (a long utterance is cut off by some browsers), and the voice list is waited for this long before the default voice is used.
  voiceMinHoldMs: positive(import.meta.env.VITE_ACC_VOICE_MIN_HOLD_MS, 300),
  voiceChunkChars: positive(import.meta.env.VITE_ACC_VOICE_CHUNK_CHARS, 200),
  voiceVoicesWaitMs: positive(import.meta.env.VITE_ACC_VOICE_VOICES_WAIT_MS, 1_500),
  // ERZA at rest and between states: a blink every so often and how long it takes, a breath's period and rise in portrait pixels,
  // and how long a change of state takes to settle in.
  erzaBlinkSeconds: positive(import.meta.env.VITE_ACC_ERZA_BLINK_SECONDS, 5.5),
  erzaBlinkMs: positive(import.meta.env.VITE_ACC_ERZA_BLINK_MS, 170),
  erzaBreathSeconds: positive(import.meta.env.VITE_ACC_ERZA_BREATH_SECONDS, 5.5),
  erzaBreathPx: positive(import.meta.env.VITE_ACC_ERZA_BREATH_PX, 4),
  erzaStateEaseMs: positive(import.meta.env.VITE_ACC_ERZA_STATE_EASE_MS, 450),
  // ERZA in 3D on Home, when this VRM model exists: how many embers drift around her, and how long after a drag she turns back to face you.
  erzaModelUrl: import.meta.env.VITE_ACC_ERZA_MODEL_URL ?? '/erza/erza.vrm',
  erzaEmberCount: positive(import.meta.env.VITE_ACC_ERZA_EMBER_COUNT, 520),
  erzaReturnSeconds: positive(import.meta.env.VITE_ACC_ERZA_RETURN_SECONDS, 6),
  runtimeServersInline: positive(import.meta.env.VITE_ACC_RUNTIME_SERVERS_INLINE, 4),
  schedulePollMs: positive(import.meta.env.VITE_ACC_SCHEDULE_POLL_MS, 10_000),
  // The agent browser: input events per request, matching the server's ACC_BROWSER_INPUT_MAX_EVENTS.
  browserInputMaxEvents: positive(import.meta.env.VITE_ACC_BROWSER_INPUT_MAX_EVENTS, 64),
  // The workflow builder: the pause after an edit before the draft saves, edits to one step within this long count as one undo, a test run is read this often, and the canvas grid in pixels.
  builderSaveMs: positive(import.meta.env.VITE_ACC_BUILDER_SAVE_MS, 700),
  builderUndoMergeMs: positive(import.meta.env.VITE_ACC_BUILDER_UNDO_MERGE_MS, 900),
  builderRunPollMs: positive(import.meta.env.VITE_ACC_BUILDER_RUN_POLL_MS, 700),
  builderColumnPx: positive(import.meta.env.VITE_ACC_BUILDER_COLUMN_PX, 280),
  builderRowPx: positive(import.meta.env.VITE_ACC_BUILDER_ROW_PX, 150),
  // The canvas zoom range, one zoom button step, the margin kept around a fitted graph and the smallest zoom a graph opens at.
  builderZoomMin: positive(import.meta.env.VITE_ACC_BUILDER_ZOOM_MIN, 0.1),
  builderZoomMax: positive(import.meta.env.VITE_ACC_BUILDER_ZOOM_MAX, 2),
  builderZoomStep: positive(import.meta.env.VITE_ACC_BUILDER_ZOOM_STEP, 1.25),
  builderFitPadPx: positive(import.meta.env.VITE_ACC_BUILDER_FIT_PAD_PX, 48),
  builderStartZoom: positive(import.meta.env.VITE_ACC_BUILDER_START_ZOOM, 0.8),
  // Ports resize to the zoom once it has held this long: resizing them on every zoom step drops frames on a large workflow.
  builderPortSettleMs: positive(import.meta.env.VITE_ACC_BUILDER_PORT_SETTLE_MS, 150),
  // Steps snap to this grid, a step card is this wide, and a condition label on a connection is at most this wide.
  builderGridPx: positive(import.meta.env.VITE_ACC_BUILDER_GRID_PX, 24),
  builderNodeWidthPx: positive(import.meta.env.VITE_ACC_BUILDER_NODE_WIDTH_PX, 232),
  builderAgentWidthPx: positive(import.meta.env.VITE_ACC_BUILDER_AGENT_WIDTH_PX, 336),
  builderLabelMaxPx: positive(import.meta.env.VITE_ACC_BUILDER_LABEL_MAX_PX, 150),
  // Tidy up: the space left between steps in a column and between columns.
  builderLayoutNodeGapPx: positive(import.meta.env.VITE_ACC_BUILDER_LAYOUT_NODE_GAP_PX, 48),
  builderLayoutRankGapPx: positive(import.meta.env.VITE_ACC_BUILDER_LAYOUT_RANK_GAP_PX, 120),
  // A graph opens fitted when its zoom would be at least builderReadableZoom, else at the entry at builderStartZoom. The steps menu remembers this many recent steps, a runs page and a notes limit follow.
  // At 0.6 the ports, capped at their 42px row pitch, still show 24px on screen.
  builderReadableZoom: positive(import.meta.env.VITE_ACC_BUILDER_READABLE_ZOOM, 0.6),
  builderFitMinZoom: positive(import.meta.env.VITE_ACC_BUILDER_FIT_MIN_ZOOM, 0.6),
  builderRecentSteps: positive(import.meta.env.VITE_ACC_BUILDER_RECENT_STEPS, 5),
  builderRunsPage: positive(import.meta.env.VITE_ACC_BUILDER_RUNS_PAGE, 15),
  builderNotesMax: positive(import.meta.env.VITE_ACC_BUILDER_NOTES_MAX, 50),
  builderNoteChars: positive(import.meta.env.VITE_ACC_BUILDER_NOTE_CHARS, 2_000),
  builderNoteWidthPx: positive(import.meta.env.VITE_ACC_BUILDER_NOTE_WIDTH_PX, 220),
  builderNoteHeightPx: positive(import.meta.env.VITE_ACC_BUILDER_NOTE_HEIGHT_PX, 120),
  // The agent and dynamic step forms start from these: remembered-approval hours, a model guard's threshold, an agent's turns, a map's parallel items, a loop's rounds, and how long an edge label may be.
  builderGrantHours: positive(import.meta.env.VITE_ACC_BUILDER_GRANT_HOURS, 8),
  builderGuardThreshold: positive(import.meta.env.VITE_ACC_BUILDER_GUARD_THRESHOLD, BUILDER_DEFAULTS.guardThreshold),
  builderAgentTurns: positive(import.meta.env.VITE_ACC_BUILDER_AGENT_TURNS, BUILDER_DEFAULTS.agentTurns),
  builderMapConcurrency: positive(import.meta.env.VITE_ACC_BUILDER_MAP_CONCURRENCY, BUILDER_DEFAULTS.mapConcurrency),
  builderUntilMax: positive(import.meta.env.VITE_ACC_BUILDER_UNTIL_MAX, BUILDER_DEFAULTS.untilMax),
  builderEdgeLabelChars: positive(import.meta.env.VITE_ACC_BUILDER_EDGE_LABEL_CHARS, 40),
  builderPreviewChars: positive(import.meta.env.VITE_ACC_BUILDER_PREVIEW_CHARS, 240),
  // How long an answered approval card keeps saying what happened before the list drops it.
  approvalKeepMs: positive(import.meta.env.VITE_ACC_APPROVAL_KEEP_MS, 8_000),
  notifyPollMs: positive(import.meta.env.VITE_ACC_NOTIFY_POLL_MS, 15_000),
  liveDebounceMs: positive(import.meta.env.VITE_ACC_LIVE_DEBOUNCE_MS, 300),
  // The knowledge map: the share of a level's files under which parts fold into one cell, the zoom range and steps, the pause before a search.
  mapSmallPartShare: positive(import.meta.env.VITE_ACC_MAP_SMALL_PART_SHARE, 0.01),
  mapZoomMax: positive(import.meta.env.VITE_ACC_MAP_ZOOM_MAX, 8),
  mapZoomStep: positive(import.meta.env.VITE_ACC_MAP_ZOOM_STEP, 1.5),
  mapWheelZoom: positive(import.meta.env.VITE_ACC_MAP_WHEEL_ZOOM, 0.01),
  mapFindDelayMs: positive(import.meta.env.VITE_ACC_MAP_FIND_DELAY_MS, 150),
  // The model catalog lists this many entries before a Show all button.
  catalogRowsShown: positive(import.meta.env.VITE_ACC_CATALOG_ROWS_SHOWN, 10),
  guideSearchResults: positive(import.meta.env.VITE_ACC_GUIDE_SEARCH_RESULTS, 30),
  // An approval's toast stays longer than a plain one; the reminder comes this long before the deadline; open approvals are checked this often.
  approvalToastMs: positive(import.meta.env.VITE_ACC_APPROVAL_TOAST_MS, 12_000),
  approvalRemindBeforeMs: positive(import.meta.env.VITE_ACC_APPROVAL_REMIND_BEFORE_MS, 120_000),
  approvalNudgeTickMs: positive(import.meta.env.VITE_ACC_APPROVAL_NUDGE_TICK_MS, 5_000),
  toastMs: positive(import.meta.env.VITE_ACC_TOAST_MS, 4_000),
  // How long an Undo stays offered; a deferred change is carried out when it runs out.
  undoMs: positive(import.meta.env.VITE_ACC_UNDO_MS, 8_000),
  bridgePollMs: positive(import.meta.env.VITE_ACC_BRIDGE_POLL_MS, 15_000),
  bridgeRetryMs: positive(import.meta.env.VITE_ACC_BRIDGE_RETRY_MS, 2_000),
  // The bridge compares its folder on its own timer; the page only reads the last answer this often.
  versionPollMs: positive(import.meta.env.VITE_ACC_VERSION_POLL_MS, 60_000),
  // Coming back to a screen, its scroll position is restored once the content is tall enough, or given up after this.
  scrollRestoreMs: positive(import.meta.env.VITE_ACC_SCROLL_RESTORE_MS, 1_500),
  paletteResultsPerKind: positive(import.meta.env.VITE_ACC_PALETTE_RESULTS_PER_KIND, 6),
  // A search page section narrowed to one kind lists up to this many.
  searchPageResults: positive(import.meta.env.VITE_ACC_SEARCH_PAGE_RESULTS, 30),
  // Above this many conversations, the list offers a search box.
  conversationSearchFrom: positive(import.meta.env.VITE_ACC_CONVERSATION_SEARCH_FROM, 6),
  // A reply this short between two runs of tool work reads as narration and folds into the work line.
  narrationFoldChars: positive(import.meta.env.VITE_ACC_NARRATION_FOLD_CHARS, 280),
  newChatSuggestions: positive(import.meta.env.VITE_ACC_NEW_CHAT_SUGGESTIONS, 3),
  // A draft up to this long that reads as a question is offered an answer without a session.
  askHereMaxChars: positive(import.meta.env.VITE_ACC_ASK_HERE_MAX_CHARS, 160),
  // How many files the composer's attach picker lists, recent ones before typing and matches after.
  attachRowsShown: positive(import.meta.env.VITE_ACC_ATTACH_ROWS_SHOWN, 12),
  // Tool names that only read; a run of finished ones folds into one line. Search tools count as searches, the rest as reads.
  readTools: (import.meta.env.VITE_ACC_READ_TOOLS ?? 'Read,NotebookRead,LS,WebFetch').split(',').map((p: string) => p.trim()).filter(Boolean),
  searchTools: (import.meta.env.VITE_ACC_SEARCH_TOOLS ?? 'Grep,Glob,WebSearch').split(',').map((p: string) => p.trim()).filter(Boolean),
  attachQuietPaths: (import.meta.env.VITE_ACC_ATTACH_QUIET_PATHS ?? '.agents/,.claude/,.codex/,.harness-archive/,artifacts/workflow-runs/').split(',').map((p: string) => p.trim()).filter(Boolean),
  // While past conversations are still being indexed, a message search asks again this often.
  messageSearchPollMs: positive(import.meta.env.VITE_ACC_MESSAGE_SEARCH_POLL_MS, 1_500),
  // How long a message opened from a search stays ringed.
  landedMs: positive(import.meta.env.VITE_ACC_LANDED_MS, 2_400),
  kitRecentShown: positive(import.meta.env.VITE_ACC_KIT_RECENT_SHOWN, 8),
  queuedMessages: positive(import.meta.env.VITE_ACC_QUEUED_MESSAGES, 5),
  // A path's folder is cut in the middle beyond this many characters; the whole path stays on hover.
  pathFolderChars: positive(import.meta.env.VITE_ACC_PATH_FOLDER_CHARS, 48),
  // Above this many agents, the Agents screen offers a search box.
  agentSearchFrom: positive(import.meta.env.VITE_ACC_AGENT_SEARCH_FROM, 8),
  modelPullPollMs: positive(import.meta.env.VITE_ACC_MODEL_PULL_POLL_MS, 1_000),
  // Artifacts: files a turn lists before "Show all", rows of a CSV table and entries of a JSON tree shown, and the text
  // kept on each side of a commented passage to find it again after edits.
  artifactTurnFiles: positive(import.meta.env.VITE_ACC_ARTIFACT_TURN_FILES, 8),
  artifactTableRows: positive(import.meta.env.VITE_ACC_ARTIFACT_TABLE_ROWS, 500),
  artifactJsonNodes: positive(import.meta.env.VITE_ACC_ARTIFACT_JSON_NODES, 1_500),
  reviewContextChars: positive(import.meta.env.VITE_ACC_REVIEW_CONTEXT_CHARS, 64),
  // The Dashboard reads its figures again this often while it is open; Refresh reads them at once.
  dashboardPollMs: positive(import.meta.env.VITE_ACC_DASHBOARD_POLL_MS, 60_000),
};

const builtShortcut: string = import.meta.env.VITE_ACC_VOICE_SHORTCUT ?? 'Ctrl+Space';
export const settings = { ...built, voiceShortcut: typeof own.voiceShortcut === 'string' ? own.voiceShortcut : builtShortcut };
setTunables({ agentTurns: settings.builderAgentTurns, guardThreshold: settings.builderGuardThreshold, mapConcurrency: settings.builderMapConcurrency, untilMax: settings.builderUntilMax });
// The few a person would tune for themselves; the rest are tuning for whoever builds the app.
export const PERSONAL = ['toastMs', 'undoMs'] as const;
export type PersonalSetting = (typeof PERSONAL)[number];
for (const key of PERSONAL) settings[key] = positive(own[key], built[key]);

export const builtSetting = (key: PersonalSetting): number => built[key];

// null goes back to the build's value. Applies at once: callers read settings when they need a value.
export function setPersonal(key: PersonalSetting, value: number | null): void {
  if (value === null) delete own[key]; else own[key] = value;
  settings[key] = value ?? built[key];
  try { localStorage.setItem(OWN_KEY, JSON.stringify(own)); } catch { /* private mode: this visit only */ }
}

export const builtVoiceShortcut = builtShortcut;

export function setVoiceShortcut(value: string | null): void {
  if (value === null) delete own.voiceShortcut; else own.voiceShortcut = value;
  settings.voiceShortcut = value ?? builtShortcut;
  try { localStorage.setItem(OWN_KEY, JSON.stringify(own)); } catch { /* private mode: this visit only */ }
}

// Settings marked internal stay out of the lists until this is on; per browser.
export const showsDeveloperSettings = (): boolean => own.showDeveloperSettings === true;

export function setShowDeveloperSettings(on: boolean): void {
  if (on) own.showDeveloperSettings = true; else delete own.showDeveloperSettings;
  try { localStorage.setItem(OWN_KEY, JSON.stringify(own)); } catch { /* private mode: this visit only */ }
}
