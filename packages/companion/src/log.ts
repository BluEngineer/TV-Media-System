// Console + file log (companion.log next to the config; the previous one kept as .old at 1 MB).

import fs from 'node:fs';

export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export function createLogger(file: string | null, quiet = false): Logger {
  const write = (level: string, msg: string, data?: Record<string, unknown>) => {
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${msg}${data ? ' ' + JSON.stringify(data) : ''}`;
    if (!quiet) console.log(line);
    if (!file) return;
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.old`);
      fs.appendFileSync(file, line + '\n');
    } catch {
      /* logging must never take the companion down */
    }
  };
  return {
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
  };
}
