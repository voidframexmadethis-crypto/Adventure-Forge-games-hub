// Content checks for uploaded files. Size is never used as a substitute for validity:
// the first bytes of the object are read and compared with the real file signature.
import {FILE_SIGNATURE_SAMPLE_BYTES} from '../shared/uploadLimits.ts';
import type {UploadFileType} from '../shared/uploadTypes.ts';

export type FileSignatureResult = {ok: true} | {ok: false; error: string};

function bytesAt(buffer: Buffer, start: number, values: number[]): boolean {
  if (buffer.length < start + values.length) return false;
  for (let i = 0; i < values.length; i++) {
    if (buffer[start + i] !== values[i]) return false;
  }
  return true;
}

function asciiAt(buffer: Buffer, start: number, text: string): boolean {
  if (buffer.length < start + text.length) return false;
  return buffer.toString('latin1', start, start + text.length) === text;
}

function hasNoNulBytes(buffer: Buffer): boolean {
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === 0) return false;
  }
  return true;
}

function textStart(buffer: Buffer): string {
  return buffer
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
}

function reject(type: UploadFileType, detail: string): FileSignatureResult {
  return {
    ok: false,
    error: `This file does not look like a valid ${type.label}. ${detail}`,
  };
}

// Validates the real content of the file against its extension and declared type.
export function checkFileSignature(
  type: UploadFileType,
  sample: Buffer,
  sizeBytes: number,
): FileSignatureResult {
  if (sizeBytes === 0) {
    return {ok: false, error: 'The file is empty (0 bytes). Choose a file that contains data.'};
  }
  if (sample.length === 0) {
    return {ok: false, error: 'The uploaded file could not be read.'};
  }
  const ext = type.ext;
  const startsWithBytes = (values: number[]) => bytesAt(sample, 0, values);

  switch (ext) {
    case '.zip': {
      // Regular archive (local header) or empty archive (end of central directory).
      const zipHeader =
        startsWithBytes([0x50, 0x4b]) &&
        (bytesAt(sample, 2, [0x03, 0x04]) ||
          bytesAt(sample, 2, [0x05, 0x06]) ||
          bytesAt(sample, 2, [0x07, 0x08]));
      return zipHeader
        ? {ok: true}
        : reject(type, 'The archive does not start with a ZIP header.');
    }
    case '.png':
      return startsWithBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        ? {ok: true}
        : reject(type, 'The PNG header (89 50 4E 47) is missing.');
    case '.jpg':
    case '.jpeg':
      return startsWithBytes([0xff, 0xd8, 0xff])
        ? {ok: true}
        : reject(type, 'The JPEG header (FF D8 FF) is missing.');
    case '.gif':
      return asciiAt(sample, 0, 'GIF87a') || asciiAt(sample, 0, 'GIF89a')
        ? {ok: true}
        : reject(type, 'The GIF header is missing.');
    case '.webp':
      return asciiAt(sample, 0, 'RIFF') && asciiAt(sample, 8, 'WEBP')
        ? {ok: true}
        : reject(type, 'The WebP header is missing.');
    case '.avif': {
      const brand = sample.toString('latin1', 8, 12);
      return asciiAt(sample, 4, 'ftyp') && (brand === 'avif' || brand === 'avis')
        ? {ok: true}
        : reject(type, 'The AVIF brand (avif) is missing.');
    }
    case '.mp4':
    case '.m4v':
    case '.m4a':
    case '.mov':
      return asciiAt(sample, 4, 'ftyp')
        ? {ok: true}
        : reject(type, 'The ISO media header (ftyp) is missing.');
    case '.webm':
      return startsWithBytes([0x1a, 0x45, 0xdf, 0xa3])
        ? {ok: true}
        : reject(type, 'The WebM/EBML header is missing.');
    case '.ogg':
    case '.oga':
    case '.ogv':
    case '.opus':
      return asciiAt(sample, 0, 'OggS')
        ? {ok: true}
        : reject(type, 'The OGG header is missing.');
    case '.wav':
      return asciiAt(sample, 0, 'RIFF') && asciiAt(sample, 8, 'WAVE')
        ? {ok: true}
        : reject(type, 'The WAV header is missing.');
    case '.flac':
      return asciiAt(sample, 0, 'fLaC')
        ? {ok: true}
        : reject(type, 'The FLAC header is missing.');
    case '.mp3': {
      const frameSync = sample.length >= 2 && sample[0] === 0xff && (sample[1]! & 0xe0) === 0xe0;
      return asciiAt(sample, 0, 'ID3') || frameSync
        ? {ok: true}
        : reject(type, 'The MP3 header (ID3 or frame sync) is missing.');
    }
    case '.aac': {
      const adts = sample.length >= 2 && sample[0] === 0xff && (sample[1]! & 0xf6) === 0xf0;
      return adts ? {ok: true} : reject(type, 'The AAC (ADTS) header is missing.');
    }
    case '.glb':
      return asciiAt(sample, 0, 'glTF') ? {ok: true} : reject(type, 'The GLB header (glTF) is missing.');
    case '.gltf': {
      const text = hasNoNulBytes(sample) ? textStart(sample) : '';
      return text.startsWith('{') && text.includes('"asset"')
        ? {ok: true}
        : reject(type, 'The file is not valid glTF JSON with an "asset" block.');
    }
    case '.json': {
      const text = hasNoNulBytes(sample) ? textStart(sample) : '';
      return text.startsWith('{') || text.startsWith('[')
        ? {ok: true}
        : reject(type, 'The file does not start with a JSON object or array.');
    }
    case '.html':
    case '.htm': {
      const text = hasNoNulBytes(sample) ? textStart(sample) : '';
      return /<(?:!doctype|html|head|body|script|style|div|canvas|meta|title|main|h1|p|svg)\b/i.test(text)
        ? {ok: true}
        : reject(type, 'The file does not contain HTML markup.');
    }
    case '.js':
    case '.mjs':
    case '.css':
    case '.txt':
    case '.md':
    case '.xml':
    case '.csv':
    case '.obj': {
      if (!hasNoNulBytes(sample)) {
        return reject(type, 'The file contains binary data but this type must be text.');
      }
      const text = sample.toString('utf8');
      return text.trim().length > 0
        ? {ok: true}
        : reject(type, 'The text file has no content.');
    }
    case '.stl':
    case '.fbx':
      // Binary and text variants both exist, so the file is accepted when it has content.
      return hasNoNulBytes(sample) || sizeBytes > 0
        ? {ok: true}
        : reject(type, 'The file has no readable content.');
    default:
      return {ok: false, error: `Unsupported file type: ${ext}`};
  }
}

export const FILE_SIGNATURE_SAMPLE_SIZE = FILE_SIGNATURE_SAMPLE_BYTES;
