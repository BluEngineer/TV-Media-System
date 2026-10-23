// Manual smoke test for the Win32 bindings: npx tsx packages/agent/test/win-smoke.ts
import { win } from '../src/win/ffi';
import { foregroundWindow, topLevelWindows, idleMs } from '../src/win/windows';

const w = win();
console.log('bindings', !!w, 'xinputEx', !!w?.XInputGetStateEx);
console.log('foreground', foregroundWindow());
console.log('windows', topLevelWindows().slice(0, 5).map((x) => `${x.exeName} — ${x.title.slice(0, 40)}`));
console.log('idleMs', idleMs());
if (w?.XInputGetStateEx) {
  const buf = Buffer.alloc(24);
  for (let i = 0; i < 4; i++) console.log(`xinput[${i}]`, w.XInputGetStateEx(i, buf));
}
