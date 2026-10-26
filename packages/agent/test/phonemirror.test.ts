import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-mirror-'));
process.env.TVOS_DATA_DIR = dir;
process.env.TVOS_LOG_LEVEL = 'error';

const { pairingQrText, parseDevices, parseMdnsServices, scrcpyError } = await import('../src/services/phonemirror');
const { buildQuery, hitsFrom } = await import('../src/services/mdns');

// A DNS name without compression, and one resource record.
const name = (n: string) => Buffer.concat([...n.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const record = (n: string, type: number, data: Buffer) => {
  const fixed = Buffer.alloc(10);
  fixed.writeUInt16BE(type, 0);
  fixed.writeUInt16BE(1, 2);
  fixed.writeUInt32BE(120, 4);
  fixed.writeUInt16BE(data.length, 8);
  return Buffer.concat([name(n), fixed, data]);
};

test('mDNS: the query asks one PTR question for the service', () => {
  const q = buildQuery('_adb-tls-connect._tcp.local', 0x1234);
  assert.equal(q.readUInt16BE(0), 0x1234);
  assert.equal(q.readUInt16BE(4), 1);
  assert.equal(q.subarray(12, 12 + 17).toString('latin1'), '\x10_adb-tls-connect');
  assert.equal(q.readUInt16BE(q.length - 4), 12, 'PTR');
});

test('mDNS: an answer gives the instance, its port (SRV) and address (A, else the sender)', () => {
  const service = '_adb-tls-connect._tcp.local';
  const instance = `adb-e1fe0a8-qoGRo1.${service}`;
  const srv = Buffer.concat([Buffer.from([0, 0, 0, 0, 0xa1, 0x2f]), name('Android-7.local')]); // port 41263
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(1, 6);
  header.writeUInt16BE(2, 10);
  const withA = Buffer.concat([header, record(service, 12, name(instance)), record(instance, 33, srv), record('Android-7.local', 1, Buffer.from([192, 168, 2, 31]))]);
  assert.deepEqual(hitsFrom(withA, service, '10.0.0.9'), [{ instance, port: 41263, address: '192.168.2.31' }]);
  const noA = Buffer.from(withA);
  noA.writeUInt16BE(1, 10);
  assert.deepEqual(hitsFrom(noA.subarray(0, withA.length - (name('Android-7.local').length + 14)), service, '192.168.2.31'), [{ instance, port: 41263, address: '192.168.2.31' }]);
  assert.deepEqual(hitsFrom(withA, '_googlecast._tcp.local', '192.168.2.31'), [], 'other services ignored');
});

test('phone mirror: adb mdns services split into pairing and connect entries', () => {
  const out = [
    'List of discovered mdns services',
    'adb-R58M41ABCDE-Xy9Zq1\t_adb-tls-connect._tcp\t192.168.1.23:37415',
    'tvos-1a2b3c4d\t_adb-tls-pairing._tcp.\t192.168.1.23:41237',
    'some-printer\t_ipp._tcp\t192.168.1.40:631',
    '',
  ].join('\r\n');
  assert.deepEqual(parseMdnsServices(out), [
    { name: 'adb-R58M41ABCDE-Xy9Zq1', type: 'connect', address: '192.168.1.23:37415' },
    { name: 'tvos-1a2b3c4d', type: 'pairing', address: '192.168.1.23:41237' },
  ]);
  assert.deepEqual(parseMdnsServices('List of discovered mdns services\n\n'), []);
});

test('phone mirror: adb devices -l gives serial, state and a readable model', () => {
  const out = [
    '* daemon not running; starting now at tcp:5037',
    '* daemon started successfully',
    'List of devices attached',
    'adb-R58M41ABCDE-Xy9Zq1._adb-tls-connect._tcp device product:o1sxeea model:SM_G991B device:o1s transport_id:2',
    '192.168.1.50:5555      unauthorized transport_id:3',
    '',
  ].join('\n');
  assert.deepEqual(parseDevices(out), [
    { serial: 'adb-R58M41ABCDE-Xy9Zq1._adb-tls-connect._tcp', state: 'device', model: 'SM G991B' },
    { serial: '192.168.1.50:5555', state: 'unauthorized', model: null },
  ]);
});

test('phone mirror: the pairing QR text and scrcpy errors', () => {
  assert.equal(pairingQrText('tvos-1a2b3c4d', 'pw-123'), 'WIFI:T:ADB;S:tvos-1a2b3c4d;P:pw-123;;');
  const log = ['INFO: scrcpy 5.0.1 <https://github.com/Genymobile/scrcpy>', 'ERROR: Could not find any ADB device', 'ERROR: Server connection failed'].join('\r\n');
  assert.equal(scrcpyError(log), 'Server connection failed');
  assert.equal(scrcpyError('INFO: Renderer: direct3d'), null);
});
