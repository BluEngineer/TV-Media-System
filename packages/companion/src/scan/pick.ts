// Picks the game's own executable. Stores often point at a launcher (Cyberpunk 2077 on
// GOG: Galaxy → REDprelauncher → REDlauncher → the game); the TV should start the game
// itself. The store's entries come first; a launcher among them is passed over for the
// next entry, or else for the biggest real executable in the install folder.

import fs from 'node:fs';
import path from 'node:path';

/** Launcher front ends: a menu window before the game, which a controller on the couch can't always drive. */
const LAUNCHER = /launcher|^dowser\.exe$|^playgtav\.exe$|^galaxyclient/i;

/** Never the game: installers, crash reporters, redistributables, helpers. */
const JUNK =
  /^unins\d*\.exe$|uninstall|setup|install|redist|vcredist|vc_redist|dxsetup|directx|dotnet|crash|report|bugsplat|unitycrashhandler|cefsharp|qtwebengine|webhelper|helper\.exe$|updater|patcher|easyanticheat_setup|benchmark|^ue4prereq|prereq|touchup|cleanup|^python|^7z|^notepad|^java|^node\.exe$/i;

/** Folders that hold tools, not the game. */
const SKIP_DIRS = /^(_commonredist|commonredist|redist|redistributables|__installer|directx|dotnet|vcredist|support|_support|installers?|prereq\w*|crashreport\w*|\$recycle\.bin)$/i;

export function isLauncherExe(file: string): boolean {
  return LAUNCHER.test(path.basename(file));
}

export function isJunkExe(file: string): boolean {
  return JUNK.test(path.basename(file));
}

function exists(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Every .exe under `dir` (a few levels deep), with its size. */
export function listExes(dir: string, maxDepth = 4, limit = 3000): { file: string; size: number }[] {
  const out: { file: string; size: number }[] = [];
  let seen = 0;
  const walk = (d: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (++seen > limit) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIRS.test(e.name)) walk(full, depth + 1);
      } else if (e.isFile() && /\.exe$/i.test(e.name)) {
        try {
          out.push({ file: full, size: fs.statSync(full).size });
        } catch {
          /* vanished */
        }
      }
    }
  };
  walk(dir, 0);
  return out;
}

/** The biggest executable in the install folder that isn't a launcher or a tool: usually the game. */
export function findGameExe(installDir: string): string | null {
  const list = listExes(installDir).filter((x) => !isJunkExe(x.file) && !isLauncherExe(x.file));
  list.sort((a, b) => b.size - a.size);
  return list[0]?.file ?? null;
}

export interface ExeChoice {
  exe: string | null;
  candidates: string[];
}

/**
 * `preferred`: the store's own entries, best first (absolute paths). Returns the first that
 * exists and isn't a launcher; failing that the biggest real exe in the folder; failing that
 * whatever the store said (a launcher still beats nothing).
 */
export function chooseExe(preferred: string[], installDir: string): ExeChoice {
  const existing = [...new Set(preferred.filter(Boolean).map((p) => path.normalize(p)))].filter(exists);
  const candidates = [...existing];
  let exe = existing.find((p) => !isLauncherExe(p) && !isJunkExe(p)) ?? null;
  if (!exe && installDir) {
    exe = findGameExe(installDir);
    if (exe && !candidates.some((c) => c.toLowerCase() === exe!.toLowerCase())) candidates.push(exe);
  }
  if (!exe) exe = existing[0] ?? null;
  return { exe, candidates };
}
