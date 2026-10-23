// MDC frame codec.
// Request:  0xAA, cmd, id, len, data..., checksum
// Response: 0xAA, 0xFF, id, len, 'A'|'N', rcmd, values..., checksum
// checksum = sum of all bytes after 0xAA, mod 256.

export const HEADER = 0xaa;
export const ACK = 0x41; // 'A'
export const NAK = 0x4e; // 'N'

export function checksum(bytes: ArrayLike<number>, start = 1, end = bytes.length): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += bytes[i];
  return sum & 0xff;
}

export function encodeFrame(cmd: number, displayId: number, data: number[] = []): Buffer {
  const body = [cmd & 0xff, displayId & 0xff, data.length & 0xff, ...data.map((b) => b & 0xff)];
  const cs = checksum([0, ...body]);
  return Buffer.from([HEADER, ...body, cs]);
}

export interface RawFrame {
  cmd: number;
  displayId: number;
  data: number[];
}

export interface Response {
  displayId: number;
  ack: boolean;
  rcmd: number;
  values: number[];
}

export function toResponse(frame: RawFrame): Response | null {
  if (frame.cmd !== 0xff || frame.data.length < 2) return null;
  const [an, rcmd, ...values] = frame.data;
  return { displayId: frame.displayId, ack: an === ACK, rcmd, values };
}

/**
 * Incremental parser for a TCP byte stream. Bytes before a header are skipped;
 * frames with a bad checksum are dropped and parsing resyncs on the next 0xAA.
 */
export class FrameParser {
  private buf: Buffer = Buffer.alloc(0);
  badFrames = 0;

  push(chunk: Buffer): RawFrame[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: RawFrame[] = [];
    for (;;) {
      const start = this.buf.indexOf(HEADER);
      if (start < 0) { this.buf = Buffer.alloc(0); break; }
      if (start > 0) this.buf = this.buf.subarray(start);
      if (this.buf.length < 4) break;
      const len = this.buf[3];
      const total = 4 + len + 1;
      if (this.buf.length < total) break;
      const frame = this.buf.subarray(0, total);
      if (checksum(frame, 1, total - 1) !== frame[total - 1]) {
        this.badFrames++;
        this.buf = this.buf.subarray(1);
        continue;
      }
      out.push({ cmd: frame[1], displayId: frame[2], data: Array.from(frame.subarray(4, 4 + len)) });
      this.buf = this.buf.subarray(total);
    }
    return out;
  }

  reset(): void {
    this.buf = Buffer.alloc(0);
  }
}

export function hex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}
