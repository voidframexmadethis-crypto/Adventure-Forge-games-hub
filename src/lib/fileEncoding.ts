// Text encodings for site update files. Base64 and Base85 (RFC 1924 alphabet,
// the same alphabet as Python's base64.b85encode) carry binary files as text
// inside the Owner Studio site update ZIP.

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE85_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~';

export function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    chunk += BASE64_ALPHABET[b0 >> 2];
    chunk += BASE64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    chunk += i + 1 < bytes.length ? BASE64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    chunk += i + 2 < bytes.length ? BASE64_ALPHABET[b2 & 63] : '=';
    if (chunk.length >= 65536) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (chunk) parts.push(chunk);
  return parts.join('');
}

export function encodeBase85(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 4) {
    const count = Math.min(4, bytes.length - i);
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const b3 = i + 3 < bytes.length ? bytes[i + 3] : 0;
    let value = b0 * 0x1000000 + b1 * 0x10000 + b2 * 0x100 + b3;
    const chars = new Array<string>(5);
    for (let j = 4; j >= 0; j -= 1) {
      chars[j] = BASE85_ALPHABET[value % 85];
      value = Math.floor(value / 85);
    }
    chunk += count === 4 ? chars.join('') : chars.slice(0, count + 1).join('');
    if (chunk.length >= 65536) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (chunk) parts.push(chunk);
  return parts.join('');
}
