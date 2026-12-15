// Supported Owner Studio upload file types.
// The persistent storage engine stores the declared type and verifies SHA-256 content integrity.

export type UploadCategory = 'archive' | 'image' | 'video' | 'audio' | 'code' | 'model';
export type UploadKind = 'package' | 'media';

export interface UploadFileType {
  ext: string;
  contentType: string;
  category: UploadCategory;
  label: string;
}

const TYPE_TABLE: Record<string, Omit<UploadFileType, 'ext'>> = {
  // Game packages
  '.zip': {contentType: 'application/zip', category: 'archive', label: 'ZIP archive'},

  // Web / code / data
  '.html': {contentType: 'text/html; charset=utf-8', category: 'code', label: 'HTML file'},
  '.htm': {contentType: 'text/html; charset=utf-8', category: 'code', label: 'HTML file'},
  '.js': {contentType: 'text/javascript; charset=utf-8', category: 'code', label: 'JavaScript file'},
  '.mjs': {contentType: 'text/javascript; charset=utf-8', category: 'code', label: 'JavaScript module'},
  '.css': {contentType: 'text/css; charset=utf-8', category: 'code', label: 'CSS file'},
  '.json': {contentType: 'application/json', category: 'code', label: 'JSON file'},
  '.txt': {contentType: 'text/plain; charset=utf-8', category: 'code', label: 'Text file'},
  '.md': {contentType: 'text/markdown; charset=utf-8', category: 'code', label: 'Markdown file'},
  '.xml': {contentType: 'application/xml', category: 'code', label: 'XML file'},
  '.csv': {contentType: 'text/csv; charset=utf-8', category: 'code', label: 'CSV file'},

  // Images
  '.png': {contentType: 'image/png', category: 'image', label: 'PNG image'},
  '.jpg': {contentType: 'image/jpeg', category: 'image', label: 'JPEG image'},
  '.jpeg': {contentType: 'image/jpeg', category: 'image', label: 'JPEG image'},
  '.webp': {contentType: 'image/webp', category: 'image', label: 'WebP image'},
  '.gif': {contentType: 'image/gif', category: 'image', label: 'GIF image'},
  '.avif': {contentType: 'image/avif', category: 'image', label: 'AVIF image'},

  // Audio
  '.mp3': {contentType: 'audio/mpeg', category: 'audio', label: 'MP3 audio'},
  '.wav': {contentType: 'audio/wav', category: 'audio', label: 'WAV audio'},
  '.ogg': {contentType: 'audio/ogg', category: 'audio', label: 'OGG audio'},
  '.oga': {contentType: 'audio/ogg', category: 'audio', label: 'OGG audio'},
  '.opus': {contentType: 'audio/ogg', category: 'audio', label: 'Opus audio'},
  '.m4a': {contentType: 'audio/mp4', category: 'audio', label: 'M4A audio'},
  '.aac': {contentType: 'audio/aac', category: 'audio', label: 'AAC audio'},
  '.flac': {contentType: 'audio/flac', category: 'audio', label: 'FLAC audio'},

  // Video
  '.mp4': {contentType: 'video/mp4', category: 'video', label: 'MP4 video'},
  '.m4v': {contentType: 'video/mp4', category: 'video', label: 'M4V video'},
  '.webm': {contentType: 'video/webm', category: 'video', label: 'WebM video'},
  '.mov': {contentType: 'video/quicktime', category: 'video', label: 'MOV video'},
  '.ogv': {contentType: 'video/ogg', category: 'video', label: 'OGV video'},

  // 3D models
  '.glb': {contentType: 'model/gltf-binary', category: 'model', label: 'GLB model'},
  '.gltf': {contentType: 'model/gltf+json', category: 'model', label: 'GLTF model'},
  '.obj': {contentType: 'model/obj', category: 'model', label: 'OBJ model'},
  '.stl': {contentType: 'model/stl', category: 'model', label: 'STL model'},
  '.fbx': {contentType: 'application/octet-stream', category: 'model', label: 'FBX model'},
};

export const SUPPORTED_UPLOAD_EXTENSIONS: string[] = Object.keys(TYPE_TABLE);

// HTML `accept` attribute value for inputs that take any supported file.
export const UPLOAD_ACCEPT_ATTRIBUTE = SUPPORTED_UPLOAD_EXTENSIONS.join(',');

export const MEDIA_ACCEPT_ATTRIBUTE = SUPPORTED_UPLOAD_EXTENSIONS.filter((ext) => {
  const info = TYPE_TABLE[ext];
  return info && (info.category === 'image' || info.category === 'audio' || info.category === 'video');
}).join(',');

export const IMAGE_ACCEPT_ATTRIBUTE = SUPPORTED_UPLOAD_EXTENSIONS.filter(
  (ext) => TYPE_TABLE[ext]?.category === 'image',
).join(',');

export const VIDEO_ACCEPT_ATTRIBUTE = SUPPORTED_UPLOAD_EXTENSIONS.filter(
  (ext) => TYPE_TABLE[ext]?.category === 'video',
).join(',');

export function getUploadType(filename: string): UploadFileType | null {
  const clean = String(filename || '').split('?')[0]!.split('#')[0]!;
  const dot = clean.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = clean.slice(dot).toLowerCase();
  const info = TYPE_TABLE[ext];
  if (!info) return null;
  return {ext, ...info};
}

export function isSupportedUploadFilename(filename: string): boolean {
  return getUploadType(filename) !== null;
}

// Only plain media may be served from the public /uploads/ route.
// HTML, JavaScript and other active content stay private because they would run on
// the storefront origin.
export function isPublicMediaType(ext: string): boolean {
  const info = TYPE_TABLE[String(ext || '').toLowerCase()];
  return Boolean(info && (info.category === 'image' || info.category === 'audio' || info.category === 'video'));
}

export function uploadTypeSummary(): string {
  return SUPPORTED_UPLOAD_EXTENSIONS.map((ext) => ext.slice(1).toUpperCase()).join(', ');
}
