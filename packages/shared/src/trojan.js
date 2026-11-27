import { createHash } from 'node:crypto';
import { constantTimeEqual } from './vless.js';
import { formatIPv6 } from './cf-ranges.js';

export function parseTrojan(buffer, password) {
  if (!password) return { status: 'bad' };
  if (buffer.length < 60) return { status: 'more' };
  const digest = createHash('sha224').update(password).digest('hex');
  if (!constantTimeEqual(buffer.subarray(0, 56), new TextEncoder().encode(digest)) ||
      buffer[56] !== 13 || buffer[57] !== 10 || buffer[58] !== 1) return { status: 'bad' };
  let offset = 60;
  let length;
  const type = buffer[59];
  if (type === 1) length = 4;
  else if (type === 4) length = 16;
  else if (type === 3) {
    if (buffer.length === offset) return { status: 'more' };
    length = buffer[offset++];
    if (!length) return { status: 'bad' };
  } else return { status: 'bad' };
  const end = offset + length;
  if (buffer.length < end + 4) return { status: 'more' };
  const address = buffer.subarray(offset, end);
  const host = type === 1 ? address.join('.') : type === 4 ? formatIPv6(address) : new TextDecoder().decode(address);
  const port = buffer[end] * 256 + buffer[end + 1];
  if (!port || /[\s/\x00]/.test(host) || buffer[end + 2] !== 13 || buffer[end + 3] !== 10) return { status: 'bad' };
  return { status: 'ok', host, port, payload: buffer.subarray(end + 4) };
}
