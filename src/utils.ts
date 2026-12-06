import { DownscaleEstimate, ResolutionTarget, ScannedVideo } from './types';

export const RESOLUTION_TARGETS: ResolutionTarget[] = ['2160p', '1440p', '1080p', '720p', '480p'];

export const TARGET_HEIGHTS: Record<ResolutionTarget, number> = {
  '2160p': 2160, '1440p': 1440, '1080p': 1080, '720p': 720, '480p': 480,
};

// Videos within this many pixels of the target are considered already at that resolution
// (covers 1080 vs 1088 style padding) so they are not reported as "above".
const HEIGHT_TOLERANCE = 24;

/**
 * Estimate the size of a video after downscaling it to the given resolution.
 * Assumes the same codec/quality: the video bitrate scales with the pixel count
 * (short side squared, aspect ratio preserved) while the audio track is kept as is.
 */
export function estimateDownscale(file: ScannedVideo, target: ResolutionTarget): DownscaleEstimate {
  const shortSide = Math.min(file.width, file.height);
  const targetShort = TARGET_HEIGHTS[target];
  const above = shortSide > targetShort + HEIGHT_TOLERANCE;
  if (!above || !file.size || shortSide <= 0) {
    return { above, shortSide, projectedSize: file.size, savingBytes: 0, savingPercent: 0 };
  }

  const audioFrac = file.audioBitrate && file.bitrate
    ? Math.min(0.4, file.audioBitrate / file.bitrate)
    : 0.08;
  const areaRatio = Math.min(1, (targetShort / shortSide) ** 2);
  const projectedSize = Math.round(file.size * ((1 - audioFrac) * areaRatio + audioFrac));
  const savingBytes = Math.max(0, file.size - projectedSize);
  return {
    above,
    shortSide,
    projectedSize,
    savingBytes,
    savingPercent: file.size > 0 ? savingBytes / file.size : 0,
  };
}

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(k))));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function getDefaultOutputPath(inputPath: string, codec: string): string {
  const ext = codec === 'av1' ? '.mkv' : '.mp4';
  const base = inputPath.replace(/\.[^.]+$/, '');
  return `${base}${ext}`;
}

export function codecLabel(codec: string): string {
  switch (codec) {
    case 'auto': return 'Auto (smart)';
    case 'h265': return 'H.265 / HEVC';
    case 'av1': return 'AV1';
    case 'h264': return 'H.264';
    default: return codec;
  }
}

export function presetLabel(preset: string): string {
  switch (preset) {
    case 'slow': return 'Slow (smallest file)';
    case 'medium': return 'Medium (balanced)';
    case 'fast': return 'Fast (quickest)';
    default: return preset;
  }
}

export function resolutionLabel(res: string): string {
  switch (res) {
    case 'original': return 'Original';
    case '2160p': return '4K (2160p)';
    case '1080p': return '1080p';
    case '720p': return '720p';
    case '480p': return '480p';
    default: return res;
  }
}

export const PRIMARY_VIDEO_EXTENSIONS = [
  '.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.wmv', '.m4v',
] as const;

export const SUPPORTED_VIDEO_EXTENSIONS = new Set<string>([
  '.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.wmv', '.m4v',
  '.mpg', '.mpeg', '.m2ts', '.mts', '.ts', '.ogv', '.3gp', '.vob', '.divx', '.asf',
]);

export function isSupportedVideoFile(filePathOrName: string): boolean {
  if (!filePathOrName) return false;
  const base = getBasename(filePathOrName).trim().toLowerCase();
  const lastDot = base.lastIndexOf('.');
  if (lastDot < 0) return false;
  return SUPPORTED_VIDEO_EXTENSIONS.has(base.slice(lastDot));
}

export function getBasename(filePath: string): string {
  if (!filePath) return '';
  const normalized = filePath.replace(/[\\/]+$/, '');
  if (!normalized) return filePath;
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
