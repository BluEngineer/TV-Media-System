// Manual probe: npx tsx packages/agent/test/focus-probe.ts stremio.exe
// Lists the app's top-level windows and tries to bring the first one to the front.
import { focusWindow, foregroundWindow, topLevelWindows } from '../src/win/windows';
import { win } from '../src/win/ffi';

const exe = (process.argv[2] ?? 'stremio.exe').toLowerCase();
const w = win()!;
const mine = topLevelWindows().filter((x) => x.exeName === exe);
console.log('windows', mine.map((x) => ({ hwnd: x.hwnd, title: x.title, iconic: w.IsIconic(x.hwnd) })));
console.log('foreground before', foregroundWindow()?.exeName);
if (mine[0]) {
  const ok = focusWindow(mine[0].hwnd);
  await new Promise((r) => setTimeout(r, 300));
  console.log('focusWindow returned', ok, 'foreground after', foregroundWindow()?.exeName);
}
