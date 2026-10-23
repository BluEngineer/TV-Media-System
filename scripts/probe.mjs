// Dev probe: sends one message to the local agent (dev mode, loopback = owner) and
// prints the reply plus a few state fields afterwards.
//   node scripts/probe.mjs '{"t":"home"}' [waitMs]
const msg = JSON.parse(process.argv[2] ?? '{"t":"ping"}');
const wait = Number(process.argv[3] ?? 1200);
const ws = new WebSocket('ws://127.0.0.1:8420/ws');
let state = null;
const applyPatch = (t, p) => {
  if (p === null || typeof p !== 'object' || Array.isArray(p)) return p;
  const o = t && typeof t === 'object' && !Array.isArray(t) ? { ...t } : {};
  for (const [k, v] of Object.entries(p)) v === null ? delete o[k] : (o[k] = applyPatch(o[k], v));
  return o;
};
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.t === 'hello') {
    state = m.state;
    ws.send(JSON.stringify({ ...msg, id: 1 }));
  } else if (m.t === 'patch') state = applyPatch(state, m.patch);
  else if (m.t === 'reply') console.log('reply', JSON.stringify(m));
};
setTimeout(() => {
  console.log(JSON.stringify({ foreground: state?.foreground, screen: state?.shell?.screen, child: state?.shell?.childWindow, panel: { power: state?.panel?.power, input: state?.panel?.input, backlight: state?.panel?.backlight, pip: state?.panel?.pip }, preset: state?.picture?.preset }));
  ws.close();
  process.exit(0);
}, wait);
