/**
 * Zero-Dependency Browser Archive Decompressor (GZIP & ZIP).
 * Uses native Web Streams DecompressionStream ('gzip' / 'deflate-raw') with strict
 * entry/size guards to unpack SAP CPI DataStore archives and .zip iFlow bundles
 * without external libraries.
 */

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
  text: string;
}

const MAX_ZIP_ENTRIES = 500;
const MAX_UNCOMPRESSED_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB zip-bomb safety cap

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  );
}

/**
 * Safely tries base64 decoding into raw bytes if string looks like base64.
 */
export function tryDecodeBase64ToBytes(input: string): Uint8Array | null {
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned || cleaned.length < 4 || cleaned.length % 4 === 1) return null;
  let normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (normalized.length % 4)) % 4;
  normalized = normalized.padEnd(normalized.length + pad, '=');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) return null;

  try {
    const bin = atob(normalized);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export async function decompressStreamBytes(
  bytes: Uint8Array,
  format: 'gzip' | 'deflate-raw'
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(`DecompressionStream('${format}') is unavailable in this environment.`);
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });

  // Type cast keeps compatibility across TypeScript DOM & @types/node CompressionFormat typings
  const decompressedStream = stream.pipeThrough(
    new DecompressionStream(format as unknown as 'gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>
  );
  const reader = decompressedStream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_UNCOMPRESSED_ENTRY_BYTES) {
        await reader.cancel();
        throw new Error('Archive entry exceeds 10 MB safety limit.');
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function bytesToUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i] ?? 0);
    }
    return out;
  }
}

interface CentralEntryMeta {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function parseCentralDirectory(bytes: Uint8Array): CentralEntryMeta[] | null {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (0x06054b50) near tail
  let eocdOffset = -1;
  const searchFloor = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= searchFloor; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) return null;

  const metas: CentralEntryMeta[] = [];
  let pos = cdOffset;
  const count = Math.min(entryCount, MAX_ZIP_ENTRIES);

  for (let i = 0; i < count && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    const nameStart = pos + 46;
    const name = bytesToUtf8(bytes.subarray(nameStart, Math.min(nameStart + nameLen, bytes.length)));
    metas.push({ name, method, compressedSize, uncompressedSize, localOffset });
    pos = nameStart + nameLen + extraLen + commentLen;
  }

  return metas;
}

/**
 * Extracts Stored (method 0) and Deflated (method 8) files from a standard ZIP archive.
 */
export async function extractZipEntries(zipBytes: Uint8Array): Promise<ZipEntry[]> {
  if (!isZipBytes(zipBytes)) return [];
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const metas = parseCentralDirectory(zipBytes);
  const results: ZipEntry[] = [];

  if (metas && metas.length > 0) {
    for (const meta of metas) {
      if (!meta.name || meta.name.endsWith('/')) continue;
      if (meta.uncompressedSize > MAX_UNCOMPRESSED_ENTRY_BYTES) continue;
      const off = meta.localOffset;
      if (off + 30 > zipBytes.length || view.getUint32(off, true) !== 0x04034b50) continue;
      const localNameLen = view.getUint16(off + 26, true);
      const localExtraLen = view.getUint16(off + 28, true);
      const dataStart = off + 30 + localNameLen + localExtraLen;
      const dataEnd = Math.min(dataStart + meta.compressedSize, zipBytes.length);
      if (dataStart > zipBytes.length) continue;

      const slice = zipBytes.subarray(dataStart, dataEnd);
      const unpacked =
        meta.method === 0
          ? slice
          : meta.method === 8
            ? await decompressStreamBytes(slice, 'deflate-raw')
            : null;
      if (!unpacked) continue;
      results.push({ name: meta.name, bytes: unpacked, text: bytesToUtf8(unpacked) });
    }
    return results;
  }

  // Fallback sequential Local File Header scan if EOCD missing
  let pos = 0;
  while (pos + 30 <= zipBytes.length && results.length < MAX_ZIP_ENTRIES) {
    if (view.getUint32(pos, true) !== 0x04034b50) break;
    const method = view.getUint16(pos + 8, true);
    const compressedSize = view.getUint32(pos + 18, true);
    const uncompressedSize = view.getUint32(pos + 22, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const name = bytesToUtf8(zipBytes.subarray(pos + 30, pos + 30 + nameLen));
    const dataStart = pos + 30 + nameLen + extraLen;
    const dataEnd = Math.min(dataStart + compressedSize, zipBytes.length);
    pos = dataEnd;

    if (!name || name.endsWith('/') || uncompressedSize > MAX_UNCOMPRESSED_ENTRY_BYTES) continue;
    const slice = zipBytes.subarray(dataStart, dataEnd);
    const unpacked =
      method === 0
        ? slice
        : method === 8
          ? await decompressStreamBytes(slice, 'deflate-raw')
          : null;
    if (unpacked) {
      results.push({ name, bytes: unpacked, text: bytesToUtf8(unpacked) });
    }
  }
  return results;
}
