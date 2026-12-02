// Automatic updates (docs/superpowers/specs/2026-12-01-auto-updates-design.md): checks
// GitHub every hour, prepares a newer release next to the running one, asks on the TV,
// and hands the switch to the applier (packages/watchdog/src/apply-update.ts).

import fs from 'node:fs';
import path from 'node:path';
import type { PendingUpdate, UpdateCommit, UpdateState } from '@tvos/shared';
import type { Ctx } from '../../ctx';
import { JsonStore, writeJsonAtomic } from '../../config/store';
import { createLog, errMsg } from '../../log';
import { DEV, REPO_ROOT, dirs } from '../../paths';
import { INSTALL_ROOT, VERSION_INFO, type VersionInfo } from '../../version';
import { spawnOutsideTree } from '../../win/detach';
import { fetchCommitsBetween, fetchLatestRelease, fetchText } from './github';
import { CHECK_EVERY_MS, FIRST_CHECK_MS, LATER_MS, isBad, nightInstallDue, readHistory, shouldPrompt } from './logic';
import { prepareVersion } from './prepare';

const log = createLog('update');

/** updates.json: what the agent remembers between starts. */
interface UpdateFile {
  snoozedUntil: number | null;
  /** When the offered version became ready (for the 3-day night install). */
  readySince: number | null;
  /** The version last offered and its what's new, shown again after the switch. */
  offer: { version: number; commits: UpdateCommit[] } | null;
  /** Failed versions the owner chose to try again. */
  retried: number[];
  /** The "Updated to version N" card was closed for this version. */
  seenVersion: number | null;
  /** The "didn't work" card was closed for the failure at this time. */
  seenFailureAt: number | null;
}

const defaults = (): UpdateFile => ({ snoozedUntil: null, readySince: null, offer: null, retried: [], seenVersion: null, seenFailureAt: null });

interface Manifest {
  commit?: string;
  sha256?: string;
  commits?: UpdateCommit[];
}

export interface UpdateServiceOptions {
  version?: VersionInfo;
  installRoot?: string | null;
  spawnApplier?: (args: string[]) => void;
  applierDelayMs?: number;
}

export class UpdateService {
  private store: JsonStore<UpdateFile>;
  private version: VersionInfo;
  private installRoot: string | null;
  private timers: NodeJS.Timeout[] = [];
  private checking = false;
  private fake = DEV && process.env.TVOS_FAKE_UPDATE === '1';
  private shellSince: number | null = null;
  private onPatch = () => this.onStateChange();

  constructor(
    private ctx: Ctx,
    private opts: UpdateServiceOptions = {},
  ) {
    this.version = opts.version ?? VERSION_INFO;
    this.installRoot = opts.installRoot !== undefined ? opts.installRoot : INSTALL_ROOT;
    this.store = new JsonStore<UpdateFile>(path.join(dirs.data, 'updates.json'), defaults);
  }

  private get on(): boolean {
    return this.version.packaged && this.version.version !== null && !!this.installRoot;
  }

  private set(patch: Partial<UpdateState>): void {
    this.ctx.hub.update((s) => {
      Object.assign(s.update, patch);
    });
  }

  private historyFile(): string {
    return path.join(dirs.update, 'history.jsonl');
  }

  start(): void {
    const v = this.version;
    const history = readHistory(this.historyFile());
    this.set({
      phase: this.on ? 'idle' : 'off',
      installed: { version: v.version, label: v.label, commit: v.commit, date: v.date },
      autoInstall: this.ctx.config.get().updates.autoInstall,
      history,
    });
    this.ctx.config.on('change', (c) => this.set({ autoInstall: c.updates.autoInstall }));
    this.ctx.hub.on('patch', this.onPatch);
    if (this.fake) return this.startFake();
    if (!this.on) return;

    const st = this.store.get();
    const last = history[history.length - 1];
    if (last?.ok && last.to === v.version && st.seenVersion !== v.version) {
      this.set({ justUpdated: { from: last.from, to: last.to, commits: st.offer?.version === v.version ? st.offer.commits : [] } });
    } else if (last && !last.ok && st.seenFailureAt !== last.at) {
      this.set({ failed: last });
    }
    this.reportDeps();

    this.timers.push(setTimeout(() => void this.check(false), FIRST_CHECK_MS));
    this.timers.push(setInterval(() => void this.check(false), CHECK_EVERY_MS));
    this.timers.push(setInterval(() => this.tick(), 60_000));
    this.timers.push(setInterval(() => this.reportDeps(), 3600_000));
    for (const t of this.timers) t.unref();
    this.onStateChange();
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.ctx.hub.off('patch', this.onPatch);
  }

  /** Asks GitHub for a newer release and gets it ready. `manual`: someone pressed "Check for updates". */
  async check(manual: boolean): Promise<void> {
    if (this.fake) return;
    if (!this.on) {
      if (manual) this.set({ lastError: 'Updates are off in development mode' });
      return;
    }
    if (this.checking || this.ctx.hub.s.update.phase === 'installing') return;
    this.checking = true;
    const wasReady = this.ctx.hub.s.update.phase === 'ready';
    if (!wasReady) this.set({ phase: 'checking', lastError: null });
    const repo = this.ctx.config.get().updates.repo;
    try {
      const rel = await fetchLatestRelease(repo);
      this.set({ lastCheck: Date.now(), lastError: null });
      const installed = this.version.version ?? 0;
      if (!rel || rel.version <= installed || isBad(rel.version, readHistory(this.historyFile()), this.store.get().retried)) {
        if (!wasReady) this.set({ phase: 'idle', available: null });
        return;
      }
      if (wasReady && this.ctx.hub.s.update.available?.version === rel.version) return;

      const manifest: Manifest | null = rel.manifestUrl ? (JSON.parse(await fetchText(rel.manifestUrl)) as Manifest) : null;
      const sha256 = manifest?.sha256 ?? (await fetchText(rel.shaUrl)).trim().split(/\s+/)[0];
      let commits: UpdateCommit[] = manifest?.commits ?? [];
      if (this.version.commit && manifest?.commit) {
        try {
          commits = await fetchCommitsBetween(repo, this.version.commit, manifest.commit);
        } catch (e) {
          log.info('Could not list the commits between versions; using the release notes', { error: errMsg(e) });
        }
      }
      log.info('Preparing an update', { from: installed, to: rel.version });
      this.set({ phase: 'downloading', progress: 0, available: { version: rel.version, date: rel.publishedAt, commits, sizeBytes: rel.sizeBytes } });
      await prepareVersion(this.installRoot!, rel, sha256, {
        onProgress: (f) => this.set({ progress: f, phase: f >= 1 ? 'preparing' : 'downloading' }),
      });
      this.store.update((st) => {
        if (st.offer?.version !== rel.version) st.readySince = Date.now();
        st.offer = { version: rel.version, commits };
      });
      log.info('Update ready', { version: rel.version });
      this.set({ phase: 'ready', progress: null });
    } catch (e) {
      log.warn('Update check failed', { error: errMsg(e) });
      this.set({ phase: wasReady ? 'ready' : 'error', progress: null, lastCheck: Date.now(), lastError: errMsg(e) });
    } finally {
      this.checking = false;
      this.onStateChange();
    }
  }

  /** Switches to the ready version: settings backed up, pending.json written, applier started. */
  async install(reason: 'user' | 'night'): Promise<void> {
    const s = this.ctx.hub.s.update;
    if (s.phase !== 'ready' || !s.available) throw new Error('No update is ready');
    if (this.fake) {
      log.info('Fake update: pretending to install', { reason });
      this.set({ phase: 'installing', prompt: false });
      setTimeout(() => this.set({ phase: 'ready' }), 5000).unref();
      return;
    }
    const backup = this.ctx.backups.create('pre-update');
    const pending: PendingUpdate = {
      root: this.installRoot!,
      from: this.version.version!,
      to: s.available.version,
      startedAt: Date.now(),
      backupId: backup.id,
      commits: s.available.commits,
    };
    writeJsonAtomic(path.join(dirs.update, 'pending.json'), pending);
    log.warn('Installing an update', { reason, from: pending.from, to: pending.to });
    this.set({ phase: 'installing', prompt: false });
    const args = [path.join(REPO_ROOT, 'packages', 'watchdog', 'dist', 'apply-update.js'), '--root', pending.root, '--data', dirs.data];
    // A moment for the TV to show "Updating…" before the applier stops it.
    setTimeout(() => (this.opts.spawnApplier ?? spawnApplier)(args), this.opts.applierDelayMs ?? 1500);
  }

  later(): void {
    this.store.update((st) => {
      st.snoozedUntil = Date.now() + LATER_MS;
    });
    this.onStateChange();
  }

  /** "Try again" for the version that failed last. */
  async retry(): Promise<void> {
    const failed = this.ctx.hub.s.update.failed ?? [...this.ctx.hub.s.update.history].reverse().find((h) => !h.ok) ?? null;
    if (failed) {
      this.store.update((st) => {
        if (!st.retried.includes(failed.to)) st.retried.push(failed.to);
        st.seenFailureAt = failed.at;
      });
    }
    this.set({ failed: null });
    await this.check(true);
  }

  /** Closes the "Updated" or "didn't work" card. */
  seen(): void {
    const s = this.ctx.hub.s.update;
    this.store.update((st) => {
      if (s.justUpdated) st.seenVersion = s.justUpdated.to;
      if (s.failed) st.seenFailureAt = s.failed.at;
    });
    this.set({ justUpdated: null, failed: null });
    this.onStateChange();
  }

  private onStateChange(): void {
    const s = this.ctx.hub.s;
    if (s.shell.connected) this.shellSince ??= Date.now();
    else this.shellSince = null;
    const tvInFront = s.foreground.launcher || (s.shell.connected && !this.ctx.shell?.pid);
    const prompt = !s.update.justUpdated && !s.update.failed && shouldPrompt(s, Date.now(), this.store.get().snoozedUntil, tvInFront);
    if (prompt !== s.update.prompt) this.set({ prompt });
  }

  /** Runs every minute: settle or unstick an update, and the night install. */
  tick(): void {
    this.unstickInstall();
    this.settleUnfinished();
    const s = this.ctx.hub.s.update;
    if (s.phase === 'ready' && nightInstallDue(new Date(), this.store.get().readySince, this.ctx.config.get().updates.autoInstall, this.ctx.scheduler.busyReason())) {
      void this.install('night').catch((e) => log.warn('Night install failed to start', { error: errMsg(e) }));
    }
  }

  /**
   * Still "installing" 10 minutes later while this (old) agent runs: the applier never stopped
   * it, so the switch never started. Offer the update again instead of showing "Updating…"
   * forever, and remove pending.json so the watchdog doesn't act on it.
   */
  private unstickInstall(): void {
    if (this.ctx.hub.s.update.phase !== 'installing') return;
    const file = path.join(dirs.update, 'pending.json');
    let p: PendingUpdate | null = null;
    try {
      p = JSON.parse(fs.readFileSync(file, 'utf8')) as PendingUpdate;
    } catch {
      /* gone */
    }
    if (p && Date.now() - p.startedAt < 10 * 60_000) return;
    if (p && p.from === this.version.version) fs.rmSync(file, { force: true });
    log.warn('The update did not start; offering it again', { to: p?.to });
    this.set({ phase: 'ready', lastError: 'The update did not start. Press Install to try again.' });
    this.onStateChange();
  }

  /** The applier died after a good switch: this version runs fine with its screen, so settle it. */
  private settleUnfinished(): void {
    const file = path.join(dirs.update, 'pending.json');
    let p: PendingUpdate;
    try {
      p = JSON.parse(fs.readFileSync(file, 'utf8')) as PendingUpdate;
    } catch {
      return;
    }
    if (p.to !== this.version.version || Date.now() - p.startedAt < 5 * 60_000) return;
    if (!this.shellSince || Date.now() - this.shellSince < 2 * 60_000) return;
    fs.appendFileSync(this.historyFile(), JSON.stringify({ from: p.from, to: p.to, ok: true, at: Date.now() }) + '\n');
    fs.rmSync(file, { force: true });
    log.info('Settled an update the applier left unfinished', { to: p.to });
    this.set({ history: readHistory(this.historyFile()) });
  }

  /** Programs the installer or an update could not install (deps-status.json) → Health alerts. */
  private reportDeps(): void {
    let status: Record<string, string>;
    try {
      status = JSON.parse(fs.readFileSync(path.join(dirs.update, 'deps-status.json'), 'utf8')) as Record<string, string>;
    } catch {
      return;
    }
    for (const [id, st] of Object.entries(status)) {
      if (st.startsWith('failed')) this.ctx.health.raise(`dep-${id}`, 'warn', 'updates', `Not installed: ${id} (${st.replace(/^failed:?\s*/, '') || 'unknown reason'})`);
      else this.ctx.health.resolve(`dep-${id}`);
    }
  }

  /** Development only (TVOS_FAKE_UPDATE=1): a pretend update, to see the popup and settings. */
  private startFake(): void {
    log.info('Fake update mode: version 999 is "ready"');
    this.set({
      phase: 'ready',
      lastCheck: Date.now(),
      available: {
        version: 999,
        date: new Date().toISOString(),
        sizeBytes: 180_000_000,
        commits: [
          { sha: 'f2', subject: 'Gaming tab: box art loads faster', body: 'Covers now come from the cache first, so the grid fills right away.', date: new Date().toISOString() },
          { sha: 'f1', subject: 'Fix: the TV speakers stayed muted after Decor', body: '', date: new Date().toISOString() },
        ],
      },
    });
    this.onStateChange();
  }
}

/** Starts the applier with the running version's own Node, detached, its output in the logs. */
function spawnApplier(args: string[]): void {
  const node = path.join(REPO_ROOT, 'node', 'node.exe');
  // Outside the agent's process tree: the applier stops TV OS, and the supervisor's taskkill /T
  // on the agent must not take the applier with it. It writes its own log (logs\apply-update.log).
  spawnOutsideTree(fs.existsSync(node) ? node : process.execPath, args, REPO_ROOT);
}
