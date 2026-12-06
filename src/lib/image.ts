/** Bildmaße aus PNG-, JPEG-, WebP- oder SVG-Daten lesen (ohne Bildbibliothek). */
export function imageSize(buf: Uint8Array, contentType: string): { width: number; height: number } | null {
  try {
    if (contentType === 'image/png' && buf.length > 24) {
      const dv = new DataView(buf.buffer, buf.byteOffset);
      return { width: dv.getUint32(16), height: dv.getUint32(20) };
    }
    if (contentType === 'image/jpeg') {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) return null;
        const marker = buf[i + 1];
        const len = (buf[i + 2] << 8) + buf[i + 3];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: (buf[i + 5] << 8) + buf[i + 6], width: (buf[i + 7] << 8) + buf[i + 8] };
        }
        i += 2 + len;
      }
      return null;
    }
    if (contentType === 'image/webp' && buf.length > 30) {
      const fmt = String.fromCharCode(buf[12], buf[13], buf[14], buf[15]);
      if (fmt === 'VP8X') return { width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)), height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)) };
      if (fmt === 'VP8 ') return { width: (buf[26] | (buf[27] << 8)) & 0x3fff, height: (buf[28] | (buf[29] << 8)) & 0x3fff };
      if (fmt === 'VP8L') {
        const b = buf.subarray(21, 25);
        return { width: 1 + (((b[1] & 0x3f) << 8) | b[0]), height: 1 + (((b[3] & 0xf) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)) };
      }
    }
    if (contentType === 'image/svg+xml') {
      const head = new TextDecoder().decode(buf.subarray(0, 600));
      const vb = head.match(/viewBox="[\d.]+ [\d.]+ ([\d.]+) ([\d.]+)"/);
      if (vb) return { width: Number(vb[1]), height: Number(vb[2]) };
    }
  } catch {
    return null;
  }
  return null;
}

export const ALLOWED_UPLOAD_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/svg+xml', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain',
]);
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
