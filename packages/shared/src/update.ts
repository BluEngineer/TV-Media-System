// Automatic updates from GitHub releases: state shared by the agent, the TV, the phone,
// Advanced Settings and the applier (packages/watchdog/src/apply-update.ts).

/** One commit of Bas's, shown as "what's new". */
export interface UpdateCommit {
  sha: string;
  subject: string;
  body: string;
  date: string;
}

/** One update attempt (history.jsonl, appended by the applier and the watchdog service). */
export interface UpdateResult {
  from: number | null;
  to: number;
  ok: boolean;
  at: number;
  error?: string;
}

export type UpdatePhase = 'off' | 'idle' | 'checking' | 'downloading' | 'preparing' | 'ready' | 'installing' | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  installed: { version: number | null; label: string; commit: string | null; date: string | null };
  /** A newer version that is downloaded, checked and test-started (phase "ready"), or on its way. */
  available: { version: number; date: string; commits: UpdateCommit[]; sizeBytes: number } | null;
  /** 0–1 while downloading. */
  progress: number | null;
  lastCheck: number | null;
  lastError: string | null;
  /** The TV should show the "Update available" popup now. */
  prompt: boolean;
  /** Install by itself at night after 3 days of "Later". */
  autoInstall: boolean;
  /** Shown once after a successful update. */
  justUpdated: { from: number | null; to: number; commits: UpdateCommit[] } | null;
  /** Shown once after an update that didn't work (the TV went back). */
  failed: UpdateResult | null;
  history: UpdateResult[];
}

/** <data>/update/pending.json: written before the switch, removed when it is settled. */
export interface PendingUpdate {
  /** Install root (C:\TVOS). */
  root: string;
  from: number;
  to: number;
  startedAt: number;
  backupId: string | null;
  commits: UpdateCommit[];
}

export function emptyUpdate(): UpdateState {
  return {
    phase: 'off',
    installed: { version: null, label: 'dev', commit: null, date: null },
    available: null,
    progress: null,
    lastCheck: null,
    lastError: null,
    prompt: false,
    autoInstall: true,
    justUpdated: null,
    failed: null,
    history: [],
  };
}

/** Trailer lines at the end of a commit message ("Co-Authored-By: …"). */
const TRAILER = /^[A-Za-z][A-Za-z-]*: .+$/;

/** First line = subject; the rest = body, without the trailer block at the end. */
export function parseCommitMessage(msg: string): { subject: string; body: string } {
  const lines = msg.replace(/\r\n/g, '\n').split('\n');
  const subject = (lines.shift() ?? '').trim();
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  while (lines.length && TRAILER.test(lines[lines.length - 1].trim())) lines.pop();
  return { subject, body: lines.join('\n').trim() };
}

/** "v24" → 24; anything else → null. */
export function parseTag(tag: string): number | null {
  const m = /^v(\d+)$/.exec(tag.trim());
  return m ? Number(m[1]) : null;
}
