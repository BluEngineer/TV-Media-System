import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CMD, encodeFrame, FrameParser, MdcClient, MockPanelServer, toResponse, INPUT } from '../src/index';

test('encodeFrame computes the checksum over everything after the header', () => {
  // Power on, display 0: AA 11 00 01 01 13
  assert.deepEqual([...encodeFrame(CMD.POWER, 0, [1])], [0xaa, 0x11, 0x00, 0x01, 0x01, 0x13]);
  // Status get: AA 00 00 00 00
  assert.deepEqual([...encodeFrame(CMD.STATUS, 0)], [0xaa, 0x00, 0x00, 0x00, 0x00]);
});

test('FrameParser handles split chunks, junk and bad checksums', () => {
  const p = new FrameParser();
  const ack = Buffer.from([0xaa, 0xff, 0x00, 0x03, 0x41, 0x11, 0x01, 0x55]);
  // fix checksum
  ack[7] = (0xff + 0x00 + 0x03 + 0x41 + 0x11 + 0x01) & 0xff;
  const bad = Buffer.from([0xaa, 0xff, 0x00, 0x03, 0x41, 0x11, 0x01, 0x00]);
  assert.equal(p.push(Buffer.from([0x13, 0x37])).length, 0);
  assert.equal(p.push(bad).length, 0);
  assert.equal(p.push(ack.subarray(0, 3)).length, 0);
  const frames = p.push(ack.subarray(3));
  assert.equal(frames.length, 1);
  const res = toResponse(frames[0]);
  assert.deepEqual(res, { displayId: 0, ack: true, rcmd: 0x11, values: [1] });
});

test('client talks to the mock panel, coalesces writes and reports NAKs', async () => {
  const mock = new MockPanelServer({ port: 0, latencyMs: 5 });
  const port = await mock.listen();
  const client = new MdcClient({ host: '127.0.0.1', port, timeoutMs: 1000 });
  const online = new Promise((r) => client.once('online', r));
  client.start();
  await online;

  const status = await client.get(CMD.STATUS);
  assert.equal(status[0], 1);
  assert.equal(status[3], INPUT.HDMI1);

  // Three rapid backlight writes: the two queued behind the first collapse into one.
  const writes = [10, 20, 30].map((v) => client.set(CMD.MANUAL_LAMP, [v], { coalesce: true }));
  const results = await Promise.all(writes);
  assert.deepEqual(results.map((r) => r[0]), [10, 30, 30]);
  assert.equal(mock.state.lamp, 30);

  await client.set(CMD.INPUT_SOURCE, [INPUT.HDMI2]);
  assert.equal(mock.state.input, INPUT.HDMI2);

  await client.set(CMD.POWER, [0]);
  await assert.rejects(client.set(CMD.CONTRAST, [50]), /NAK/);

  client.stop();
  await mock.close();
});

test('a per-request timeout lets a slow command finish', async () => {
  const mock = new MockPanelServer({ port: 0, latencyMs: 150 });
  const port = await mock.listen();
  const client = new MdcClient({ host: '127.0.0.1', port, timeoutMs: 50 });
  const online = new Promise((r) => client.once('online', r));
  client.start();
  await online;

  const input = await client.set(CMD.INPUT_SOURCE, [INPUT.HDMI2], { timeoutMs: 1000 });
  assert.equal(input[0], INPUT.HDMI2);
  await assert.rejects(client.get(CMD.MANUAL_LAMP), /timeout/);

  client.stop();
  await mock.close();
});
