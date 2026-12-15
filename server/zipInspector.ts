// Streaming ZIP inspection over ranged reads.
// A package of 25 TB is never downloaded or held in memory: this reads the end of the
// archive, then the central directory, then only the small entries we need (manifest, icon).
import zlib from 'node:zlib';
import {
  MAX_ZIP_CENTRAL_DIRECTORY_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_ENTRY_NAME_CHARS,
  MAX_ZIP_UNCOMPRESSED_BYTES,
} from '../shared/uploadLimits.ts';
import {isUnsafePackagePath} from '../shared/packageScan.ts';

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const EOCD_MIN_BYTES = 22;
const EOCD_SEARCH_BYTES = 66 * 1024;
const ZIP64_LOCATOR_BYTES = 20;
const ZIP64_EOCD_MIN_BYTES = 56;
const LOCAL_HEADER_BYTES = 30;
const CENTRAL_HEADER_BYTES = 46;
const MAX_COMPRESSION_RATIO = 1000;
const RATIO_GUARD_MIN_BYTES = 64 * 1024 * 1024;

export interface ZipRangeReader {
  /** Total object size in bytes. */
  size: number;
  /** Reads up to `length` bytes starting at `start`. */
  readRange(start: number, length: number): Promise<Buffer>;
}

export interface ZipEntry {
  name: string;
  sizeBytes: number;
  compressedSize: number;
  compressionMethod: number;
  localHeaderOffset: number;
  isDirectory: boolean;
  encrypted: boolean;
}

export interface ZipScanLimits {
  maxEntries: number;
  maxUncompressedBytes: number;
  maxCentralDirectoryBytes: number;
  maxEntryNameChars: number;
  uncompressedLimitLabel?: string;
}

export const DEFAULT_ZIP_SCAN_LIMITS: ZipScanLimits = {
  maxEntries: MAX_ZIP_ENTRIES,
  maxUncompressedBytes: MAX_ZIP_UNCOMPRESSED_BYTES,
  maxCentralDirectoryBytes: MAX_ZIP_CENTRAL_DIRECTORY_BYTES,
  maxEntryNameChars: MAX_ZIP_ENTRY_NAME_CHARS,
};

export type ZipScanResult =
  | {ok: true; entries: ZipEntry[]; totalUncompressedBytes: number}
  | {ok: false; error: string};

export type ZipEntryReadResult = {ok: true; data: Buffer} | {ok: false; error: string};

function readBigUInt64(buffer: Buffer, offset: number): number {
  const value = buffer.readBigUInt64LE(offset);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('ZIP archive declares a size outside the supported 64-bit range.');
  }
  return Number(value);
}

function findEndOfCentralDirectory(tail: Buffer): number {
  for (let i = tail.length - EOCD_MIN_BYTES; i >= 0; i--) {
    if (tail.readUInt32LE(i) !== EOCD_SIGNATURE) continue;
    const commentLength = tail.readUInt16LE(i + 20);
    if (i + EOCD_MIN_BYTES + commentLength <= tail.length) {
      return i;
    }
  }
  return -1;
}

function readZip64Extra(
  extra: Buffer,
  needs: {size: boolean; compressedSize: boolean; localHeaderOffset: boolean},
): {size?: number; compressedSize?: number; localHeaderOffset?: number} {
  const result: {size?: number; compressedSize?: number; localHeaderOffset?: number} = {};
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const id = extra.readUInt16LE(offset);
    const length = extra.readUInt16LE(offset + 2);
    const dataStart = offset + 4;
    if (dataStart + length > extra.length) break;
    if (id === 0x0001) {
      let cursor = dataStart;
      if (needs.size) {
        if (cursor + 8 > dataStart + length) break;
        result.size = readBigUInt64(extra, cursor);
        cursor += 8;
      }
      if (needs.compressedSize) {
        if (cursor + 8 > dataStart + length) break;
        result.compressedSize = readBigUInt64(extra, cursor);
        cursor += 8;
      }
      if (needs.localHeaderOffset) {
        if (cursor + 8 > dataStart + length) break;
        result.localHeaderOffset = readBigUInt64(extra, cursor);
      }
      break;
    }
    offset = dataStart + length;
  }
  return result;
}

interface DirectoryLocation {
  entryCount: number;
  directorySize: number;
  directoryOffset: number;
}

async function locateCentralDirectory(
  reader: ZipRangeReader,
  limits: ZipScanLimits,
): Promise<{ok: true; location: DirectoryLocation} | {ok: false; error: string}> {
  if (reader.size < EOCD_MIN_BYTES) {
    return {ok: false, error: 'This file is not a ZIP archive: it has no ZIP end record.'};
  }
  const tailLength = Math.min(reader.size, EOCD_SEARCH_BYTES);
  const tailStart = reader.size - tailLength;
  const tail = await reader.readRange(tailStart, tailLength);
  if (tail.length < EOCD_MIN_BYTES) {
    return {ok: false, error: 'The ZIP end record could not be read.'};
  }

  const eocdPos = findEndOfCentralDirectory(tail);
  if (eocdPos < 0) {
    return {ok: false, error: 'Invalid ZIP archive header or missing end record.'};
  }

  let entryCount = tail.readUInt16LE(eocdPos + 10);
  let directorySize = tail.readUInt32LE(eocdPos + 12);
  let directoryOffset = tail.readUInt32LE(eocdPos + 16);

  const needsZip64 =
    entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff;

  if (needsZip64) {
    const locatorPos = eocdPos - ZIP64_LOCATOR_BYTES;
    if (locatorPos < 0 || tail.readUInt32LE(locatorPos) !== ZIP64_LOCATOR_SIGNATURE) {
      return {ok: false, error: 'ZIP64 archive is missing its locator record.'};
    }
    const zip64EocdOffset = readBigUInt64(tail, locatorPos + 8);
    if (zip64EocdOffset + ZIP64_EOCD_MIN_BYTES > reader.size) {
      return {ok: false, error: 'ZIP64 archive declares an invalid directory position.'};
    }
    const zip64Header = await reader.readRange(zip64EocdOffset, ZIP64_EOCD_MIN_BYTES);
    if (
      zip64Header.length < ZIP64_EOCD_MIN_BYTES ||
      zip64Header.readUInt32LE(0) !== ZIP64_EOCD_SIGNATURE
    ) {
      return {ok: false, error: 'ZIP64 archive is missing its end record.'};
    }
    entryCount = readBigUInt64(zip64Header, 32);
    directorySize = readBigUInt64(zip64Header, 40);
    directoryOffset = readBigUInt64(zip64Header, 48);
  }

  if (entryCount > limits.maxEntries) {
    return {
      ok: false,
      error: `ZIP archive exceeds the ${limits.maxEntries.toLocaleString('en-US')} file limit.`,
    };
  }
  if (directorySize > limits.maxCentralDirectoryBytes) {
    return {
      ok: false,
      error: 'ZIP archive directory exceeds the configured inspection guard.',
    };
  }
  if (directoryOffset + directorySize > reader.size) {
    return {ok: false, error: 'ZIP archive directory points past the end of the file.'};
  }

  return {ok: true, location: {entryCount, directorySize, directoryOffset}};
}

// Reads and validates the archive directory without extracting file contents.
export async function scanZipDirectory(
  reader: ZipRangeReader,
  limits: ZipScanLimits = DEFAULT_ZIP_SCAN_LIMITS,
): Promise<ZipScanResult> {
  let location: DirectoryLocation;
  try {
    const located = await locateCentralDirectory(reader, limits);
    if (!located.ok) return located;
    location = located.location;
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'Failed to read ZIP directory.'};
  }

  const directory = await reader.readRange(location.directoryOffset, location.directorySize);
  if (directory.length < location.directorySize) {
    return {ok: false, error: 'The ZIP archive directory ended early.'};
  }

  const entries: ZipEntry[] = [];
  let cursor = 0;
  let totalUncompressedBytes = 0;

  while (cursor + CENTRAL_HEADER_BYTES <= directory.length) {
    if (directory.readUInt32LE(cursor) !== CENTRAL_HEADER_SIGNATURE) {
      return {ok: false, error: 'The ZIP archive directory is damaged.'};
    }
    const flags = directory.readUInt16LE(cursor + 8);
    const compressionMethod = directory.readUInt16LE(cursor + 10);
    let compressedSize = directory.readUInt32LE(cursor + 20);
    let sizeBytes = directory.readUInt32LE(cursor + 24);
    const nameLength = directory.readUInt16LE(cursor + 28);
    const extraLength = directory.readUInt16LE(cursor + 30);
    const commentLength = directory.readUInt16LE(cursor + 32);
    let localHeaderOffset = directory.readUInt32LE(cursor + 42);
    const nameStart = cursor + CENTRAL_HEADER_BYTES;
    const nameEnd = nameStart + nameLength;
    const extraEnd = nameEnd + extraLength;
    const entryEnd = extraEnd + commentLength;
    if (entryEnd > directory.length) {
      return {ok: false, error: 'The ZIP archive directory is truncated.'};
    }

    const rawName = directory.toString('utf8', nameStart, nameEnd);
    if (rawName.length > limits.maxEntryNameChars) {
      return {ok: false, error: 'ZIP archive contains an entry name longer than the inspection guard.'};
    }

    const needsZip64 =
      sizeBytes === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff;
    if (needsZip64) {
      const extra = directory.subarray(nameEnd, extraEnd);
      const zip64 = readZip64Extra(extra, {
        size: sizeBytes === 0xffffffff,
        compressedSize: compressedSize === 0xffffffff,
        localHeaderOffset: localHeaderOffset === 0xffffffff,
      });
      if (typeof zip64.size === 'number') sizeBytes = zip64.size;
      if (typeof zip64.compressedSize === 'number') compressedSize = zip64.compressedSize;
      if (typeof zip64.localHeaderOffset === 'number') {
        localHeaderOffset = zip64.localHeaderOffset;
      }
    }

    const name = rawName.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\');

    if (!isDirectory) {
      if (isUnsafePackagePath(rawName)) {
        return {ok: false, error: `Unsafe path detected in ZIP: ${rawName.slice(0, 200)}`};
      }
      if ((flags & 0x1) === 0x1) {
        return {ok: false, error: `ZIP entry is password protected: ${name.slice(0, 200)}`};
      }
      if (compressionMethod !== 0 && compressionMethod !== 8) {
        return {
          ok: false,
          error: `ZIP entry uses an unsupported compression method (${compressionMethod}).`,
        };
      }
      if (
        sizeBytes > RATIO_GUARD_MIN_BYTES &&
        compressedSize > 0 &&
        sizeBytes / compressedSize > MAX_COMPRESSION_RATIO
      ) {
        return {
          ok: false,
          error: `ZIP entry expands too far and was rejected as a possible archive bomb: ${name.slice(0, 200)}`,
        };
      }
      if (localHeaderOffset + LOCAL_HEADER_BYTES > reader.size) {
        return {ok: false, error: 'ZIP archive entry points past the end of the file.'};
      }
      totalUncompressedBytes += sizeBytes;
      if (totalUncompressedBytes > limits.maxUncompressedBytes) {
        const label = limits.uncompressedLimitLabel
          ? ` of ${limits.uncompressedLimitLabel}`
          : '';
        return {
          ok: false,
          error: `ZIP archive contents expand beyond the configured decompression-safety limit${label}.`,
        };
      }
      entries.push({
        name,
        sizeBytes,
        compressedSize,
        compressionMethod,
        localHeaderOffset,
        isDirectory: false,
        encrypted: false,
      });
    }

    cursor = entryEnd;
  }

  const files = entries.filter((entry) => !entry.isDirectory);
  if (files.length === 0) {
    return {ok: false, error: 'ZIP archive contains no files.'};
  }
  if (location.entryCount > limits.maxEntries) {
    return {
      ok: false,
      error: `ZIP archive exceeds the ${limits.maxEntries.toLocaleString('en-US')} file limit.`,
    };
  }

  return {ok: true, entries: files, totalUncompressedBytes};
}

// Reads one small entry (manifest or icon) by ranged read. Refuses large entries.
export async function readZipEntryBytes(
  reader: ZipRangeReader,
  entry: ZipEntry,
  maxBytes: number,
): Promise<ZipEntryReadResult> {
  if (entry.sizeBytes > maxBytes) {
    return {ok: false, error: `ZIP entry is larger than the ${maxBytes} byte inspection limit.`};
  }
  if (entry.compressedSize === 0 && entry.sizeBytes > 0) {
    return {ok: false, error: 'ZIP entry has no data.'};
  }

  try {
    const header = await reader.readRange(entry.localHeaderOffset, LOCAL_HEADER_BYTES);
    if (header.length < LOCAL_HEADER_BYTES || header.readUInt32LE(0) !== LOCAL_HEADER_SIGNATURE) {
      return {ok: false, error: 'ZIP entry has an invalid local header.'};
    }
    const nameLength = header.readUInt16LE(26);
    const extraLength = header.readUInt16LE(28);
    const dataStart = entry.localHeaderOffset + LOCAL_HEADER_BYTES + nameLength + extraLength;

    if (entry.sizeBytes === 0) {
      return {ok: true, data: Buffer.alloc(0)};
    }
    const compressed = await reader.readRange(dataStart, entry.compressedSize);
    if (compressed.length < entry.compressedSize) {
      return {ok: false, error: 'ZIP entry data ended early.'};
    }
    if (entry.compressionMethod === 0) {
      return {ok: true, data: compressed.subarray(0, Math.min(compressed.length, maxBytes))};
    }
    const inflated = zlib.inflateRawSync(compressed, {maxOutputLength: maxBytes});
    if (inflated.length !== entry.sizeBytes) {
      return {ok: false, error: 'ZIP entry size does not match its directory record.'};
    }
    return {ok: true, data: inflated};
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown decompression error';
    return {ok: false, error: `ZIP entry could not be read: ${message}`};
  }
}
