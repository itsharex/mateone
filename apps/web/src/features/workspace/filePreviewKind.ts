export type WorkspaceFilePreviewKind =
  | 'html'
  | 'md'
  | 'svg'
  | 'image'
  | 'model3d'
  | 'binary';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico']);
const MODEL3D_EXTS = new Set(['.glb', '.gltf', '.obj']);
const BINARY_EXTS = new Set([
  '.pptx',
  '.ppt',
  '.key',
  '.odp',
  '.docx',
  '.doc',
  '.pages',
  '.odt',
  '.rtf',
  '.epub',
  '.xlsx',
  '.xls',
  '.numbers',
  '.ods',
  '.blend',
  '.blend1',
  '.blend2',
  '.fbx',
  '.usd',
  '.usdz',
  '.stl',
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.mp3',
  '.wav',
  '.m4a',
  '.flac',
  '.ogg',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.rar',
  '.bz2',
  '.xz',
  '.dmg',
  '.exe',
  '.wasm',
  '.psd',
  '.exr',
  '.hdr',
  '.sqlite',
  '.sqlite3',
  '.db',
  '.parquet',
]);

function getExtension(relPath?: string): string {
  if (!relPath) return '';
  const clean = relPath.split('?')[0].split('#')[0];
  const base = clean.split('/').pop() ?? clean;
  const idx = base.lastIndexOf('.');
  if (idx < 0) return '';
  return base.slice(idx).toLowerCase();
}

export function getWorkspaceFilePreviewKind(relPath?: string): WorkspaceFilePreviewKind | null {
  const ext = getExtension(relPath);
  if (!ext) return null;
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.md' || ext === '.markdown') return 'md';
  if (ext === '.svg') return 'svg';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (MODEL3D_EXTS.has(ext)) return 'model3d';
  if (BINARY_EXTS.has(ext)) return 'binary';
  return null;
}

export function isBinaryPreviewKind(kind: WorkspaceFilePreviewKind | null): boolean {
  return kind === 'image' || kind === 'model3d' || kind === 'binary';
}

export function getBinaryFileLabel(relPath: string): string {
  const ext = getExtension(relPath);
  switch (ext) {
    case '.blend':
    case '.blend1':
    case '.blend2':
      return 'Blender 3D';
    case '.fbx':
    case '.usd':
    case '.usdz':
    case '.stl':
      return `3D (${ext.slice(1).toUpperCase()})`;
    case '.glb':
    case '.gltf':
    case '.obj':
      return `3D (${ext.slice(1).toUpperCase()})`;
    case '.pptx':
    case '.ppt':
      return 'PowerPoint';
    case '.key':
      return 'Keynote';
    case '.docx':
    case '.doc':
      return 'Word';
    case '.xlsx':
    case '.xls':
      return 'Excel';
    case '.odp':
    case '.odt':
    case '.ods':
      return 'OpenDocument';
    case '.zip':
    case '.tar':
    case '.gz':
    case '.7z':
    case '.rar':
    case '.bz2':
    case '.xz':
      return 'Archive';
    case '.mp3':
    case '.wav':
    case '.m4a':
    case '.flac':
    case '.ogg':
      return 'Audio';
    case '.sqlite':
    case '.sqlite3':
    case '.db':
      return 'SQLite DB';
    case '.mp4':
    case '.mov':
    case '.mkv':
    case '.webm':
    case '.avi':
      return 'Video';
    case '.pdf':
      return 'PDF';
    case '.exr':
    case '.hdr':
      return 'HDR Image';
    case '.psd':
      return 'Photoshop';
    default:
      return ext ? ext.slice(1).toUpperCase() : 'Binary';
  }
}
