// Standalone mock panel: npm run mock-mdc [-- --port 1515]
import { MockPanelServer } from './mock-server';

const portArg = process.argv.indexOf('--port');
const port = portArg > 0 ? Number(process.argv[portArg + 1]) : 1515;
const server = new MockPanelServer({ port, host: '0.0.0.0', log: (m) => console.log(`[mock-mdc] ${m}`) });
server.on('change', (s) => console.log('[mock-mdc] state', JSON.stringify({ power: s.power, input: s.input, lamp: s.lamp, tone: s.colorTone, pip: s.pipOn })));
server.listen().then((p) => console.log(`[mock-mdc] listening on :${p}`));
