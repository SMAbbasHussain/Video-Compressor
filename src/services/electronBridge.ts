/// <reference types="vite/client" />
import {
  BatchFileResult,
  BatchItem,
  CompressionProgress,
  CompressionResult,
  CompressionSettings,
  DownscaleComplete,
  DownscaleFileResult,
  DownscaleProgress,
  ElectronAPI,
  FileAnalysis,
  FileInfo,
  ResolutionTarget,
  ScanProgress,
  ScanSummary,
  ScannedVideo,
} from '../types';
import { clampPercent, getBasename, isSupportedVideoFile } from '../utils';

export type RuntimeMode =
  | 'electron'
  | 'preview'
  | 'electron-preload-error'
  | 'browser-unsupported';

function hasPreviewQueryFlag(): boolean {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') {
    return false;
  }
  try {
    return new URLSearchParams(window.location.search).get('preview') === '1';
  } catch {
    return false;
  }
}

function hasViteDevEnv(): boolean {
  try {
    const isDevEnv =
      typeof import.meta !== 'undefined' &&
      Boolean((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV);
    return isDevEnv;
  } catch {
    return false;
  }
}

export function getRuntimeMode(): RuntimeMode {
  if (typeof window !== 'undefined' && window.electronAPI) {
    return 'electron';
  }
  if (typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent || '')) {
    return 'electron-preload-error';
  }
  if (hasViteDevEnv() || hasPreviewQueryFlag()) {
    return 'preview';
  }
  return 'browser-unsupported';
}

export function isElectronEnvironment(): boolean {
  return getRuntimeMode() === 'electron';
}

export function isInteractivePreview(): boolean {
  return getRuntimeMode() === 'preview';
}

export interface ProbedBrowserFile {
  path: string;
  name: string;
  info: FileInfo;
}

const PRELOAD_ERROR_MESSAGE =
  'Electron preload bridge failed to initialize. Restart the desktop app or check electron/preload.ts.';
const BROWSER_UNSUPPORTED_MESSAGE =
  'Desktop Electron runtime is required for video compression — open the desktop app to compress or scan local files.';

function getUnavailableErrorMessage(
  mode: 'electron-preload-error' | 'browser-unsupported'
): string {
  return mode === 'electron-preload-error'
    ? PRELOAD_ERROR_MESSAGE
    : BROWSER_UNSUPPORTED_MESSAGE;
}

// ---- Preview Mode Listener Registries & Timer Tracking ----

const progressListeners = new Set<(progress: CompressionProgress) => void>();
const completeListeners = new Set<(result: CompressionResult) => void>();
const batchProgressListeners = new Set<
  (progress: {
    currentIndex: number;
    totalCount: number;
    currentFilePath: string;
    compression?: CompressionProgress;
  }) => void
>();
const batchCompleteListeners = new Set<(result: { files: BatchFileResult[] }) => void>();
const scanProgressListeners = new Set<(progress: ScanProgress) => void>();
const downscaleProgressListeners = new Set<(progress: DownscaleProgress) => void>();
const downscaleCompleteListeners = new Set<(result: DownscaleComplete) => void>();

const activeTimers = new Set<ReturnType<typeof setTimeout>>();

interface PreviewCompressionTask {
  kind: 'single' | 'batch' | 'downscale';
  cancel: (silent?: boolean) => void;
}

interface PreviewScanTask {
  cancel: (silent?: boolean) => void;
}

let activeCompressionTask: PreviewCompressionTask | null = null;
let activeScanTask: PreviewScanTask | null = null;

function scheduleTimer(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  const id = setTimeout(() => {
    activeTimers.delete(id);
    fn();
  }, ms);
  activeTimers.add(id);
  return id;
}

function clearTrackedTimer(id: ReturnType<typeof setTimeout> | null | undefined): void {
  if (id !== null && id !== undefined) {
    clearTimeout(id);
    activeTimers.delete(id);
  }
}

export function disposePreviewTasks(): void {
  if (activeCompressionTask) {
    activeCompressionTask.cancel(true);
    activeCompressionTask = null;
  }
  if (activeScanTask) {
    activeScanTask.cancel(true);
    activeScanTask = null;
  }
  for (const id of activeTimers) {
    clearTimeout(id);
  }
  activeTimers.clear();
}

// ---- Deterministic Preview Fixtures ----

const SAMPLE_QUEUE_ITEMS: ProbedBrowserFile[] = [
  {
    path: 'C:\\Videos\\Vacation_4K_Sunset.mp4',
    name: 'Vacation_4K_Sunset.mp4',
    info: {
      duration: 142,
      width: 3840,
      height: 2160,
      size: 548_200_000,
      codec: 'h264',
      codecProfile: 'High',
      bitrate: 30_800_000,
      fps: 60,
      audioCodec: 'aac',
      audioBitrate: 192_000,
      audioChannels: 2,
      pixelFormat: 'yuv420p',
    },
  },
  {
    path: 'C:\\Videos\\Screen_Recording_HEVC.mp4',
    name: 'Screen_Recording_HEVC.mp4',
    info: {
      duration: 95,
      width: 1920,
      height: 1080,
      size: 24_500_000,
      codec: 'hevc',
      codecProfile: 'Main',
      bitrate: 2_060_000,
      fps: 30,
      audioCodec: 'aac',
      audioBitrate: 128_000,
      audioChannels: 2,
      pixelFormat: 'yuv420p',
    },
  },
  {
    path: 'C:\\Videos\\Camera_Raw_Clip.mov',
    name: 'Camera_Raw_Clip.mov',
    info: {
      duration: 78,
      width: 2560,
      height: 1440,
      size: 295_000_000,
      codec: 'h264',
      codecProfile: 'High',
      bitrate: 30_250_000,
      fps: 60,
      audioCodec: 'pcm_s16le',
      audioBitrate: 1_536_000,
      audioChannels: 2,
      pixelFormat: 'yuv420p',
    },
  },
];

const SAMPLE_SCAN_FOLDER = 'C:\\Videos\\Camera Roll';

const SAMPLE_SCAN_VIDEOS: ScannedVideo[] = [
  {
    path: 'C:\\Videos\\Camera Roll\\Drone_Coastline_4K.mp4',
    name: 'Drone_Coastline_4K.mp4',
    relativePath: 'Drone_Coastline_4K.mp4',
    size: 842_000_000,
    width: 3840,
    height: 2160,
    duration: 184,
    codec: 'h264',
    fps: 60,
    bitrate: 36_600_000,
    audioBitrate: 192_000,
    audioCodec: 'aac',
  },
  {
    path: 'C:\\Videos\\Camera Roll\\Events\\Stage_Recap_4K.mov',
    name: 'Stage_Recap_4K.mov',
    relativePath: 'Events\\Stage_Recap_4K.mov',
    size: 615_000_000,
    width: 3840,
    height: 2160,
    duration: 152,
    codec: 'h264',
    fps: 30,
    bitrate: 32_300_000,
    audioBitrate: 256_000,
    audioCodec: 'aac',
  },
  {
    path: 'C:\\Videos\\Camera Roll\\Studio\\Portrait_Interview_1440p.mp4',
    name: 'Portrait_Interview_1440p.mp4',
    relativePath: 'Studio\\Portrait_Interview_1440p.mp4',
    size: 312_000_000,
    width: 1440,
    height: 2560,
    duration: 118,
    codec: 'hevc',
    fps: 30,
    bitrate: 21_100_000,
    audioBitrate: 160_000,
    audioCodec: 'aac',
  },
  {
    path: 'C:\\Videos\\Camera Roll\\Clips\\Gameplay_1080p.mkv',
    name: 'Gameplay_1080p.mkv',
    relativePath: 'Clips\\Gameplay_1080p.mkv',
    size: 168_000_000,
    width: 1920,
    height: 1080,
    duration: 96,
    codec: 'h264',
    fps: 60,
    bitrate: 14_000_000,
    audioBitrate: 192_000,
    audioCodec: 'aac',
  },
  {
    path: 'C:\\Videos\\Camera Roll\\Archive\\Mobile_720p.mp4',
    name: 'Mobile_720p.mp4',
    relativePath: 'Archive\\Mobile_720p.mp4',
    size: 44_000_000,
    width: 1280,
    height: 720,
    duration: 62,
    codec: 'h264',
    fps: 30,
    bitrate: 5_670_000,
    audioBitrate: 128_000,
    audioCodec: 'aac',
  },
];

function synthesizeBrowserFileInfo(file: File): FileInfo {
  const safeSize = Math.max(256_000, file.size || 24_000_000);
  const ext = file.name.split('.').pop()?.toLowerCase() || 'mp4';
  const is4kHint = /4k|2160|uhd/i.test(file.name) || safeSize > 300_000_000;
  const is1440Hint = /1440|qhd|2k/i.test(file.name) || (!is4kHint && safeSize > 120_000_000);
  const width = is4kHint ? 3840 : is1440Hint ? 2560 : 1920;
  const height = is4kHint ? 2160 : is1440Hint ? 1440 : 1080;
  const codec = ext === 'webm' ? 'vp9' : ext === 'mkv' ? 'hevc' : 'h264';
  const duration = Math.max(12, Math.round(safeSize / 1_500_000));
  const bitrate = Math.round((safeSize * 8) / duration);
  return {
    duration,
    width,
    height,
    size: safeSize,
    codec,
    bitrate,
    fps: is4kHint ? 60 : 30,
    audioCodec: 'aac',
    audioBitrate: 160_000,
    audioChannels: 2,
    pixelFormat: 'yuv420p',
  };
}

function buildPreviewRecommendation(
  file: { path: string; info?: FileInfo },
  qualityBias = 70
): FileAnalysis {
  const info = file.info;
  const codec = (info?.codec || 'h264').toLowerCase();
  const isEfficientCodec = codec === 'hevc' || codec === 'h265' || codec === 'av1';
  const lowBitrate = info ? info.bitrate < 3_000_000 : false;
  const highQualityBias = qualityBias >= 75;
  const willIncrease = Boolean(isEfficientCodec && (lowBitrate || highQualityBias));

  const biasFactor = (100 - clampPercent(qualityBias)) / 100; // higher quality -> less reduction
  const rawReduction = willIncrease
    ? -(0.06 + (clampPercent(qualityBias) / 100) * 0.08)
    : Math.max(0.18, Math.min(0.72, 0.28 + biasFactor * 0.45));

  const targetResolution =
    info && Math.min(info.width, info.height) > 2160 ? '2160p' : 'original';

  return {
    recommended: {
      codec: isEfficientCodec ? 'av1' : 'h265',
      quality: Math.max(45, Math.min(85, qualityBias)),
      preset: 'medium',
      resolution: targetResolution,
      audioMode: info?.audioBitrate && info.audioBitrate > 192_000 ? 'optimize' : 'copy',
      hwAccel: !isEfficientCodec,
    },
    estimatedReduction: rawReduction,
    willIncrease,
    reasoning: willIncrease
      ? `Already ${codec.toUpperCase()} at low bitrate; re-encoding at Q${qualityBias} may expand size`
      : `${codec.toUpperCase()} source compresses cleanly to H.265 at Q${qualityBias}`,
    warnings: willIncrease
      ? ['Already efficient — original will be kept if output is larger']
      : [],
  };
}

function formatPreviewMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---- Exported Preview Mode Helpers ----

export async function probeBrowserFiles(
  files: FileList | File[]
): Promise<ProbedBrowserFile[]> {
  if (getRuntimeMode() !== 'preview') {
    return [];
  }
  const list = Array.from(files);
  const valid = list.filter((f) => isSupportedVideoFile(f.name));
  return valid.map((file) => ({
    path: `/preview/${file.name}`,
    name: file.name,
    info: synthesizeBrowserFileInfo(file),
  }));
}

export async function loadSampleQueue(): Promise<ProbedBrowserFile[]> {
  const mode = getRuntimeMode();
  if (mode !== 'preview') {
    if (mode === 'electron-preload-error' || mode === 'browser-unsupported') {
      throw new Error(getUnavailableErrorMessage(mode));
    }
    return [];
  }
  return SAMPLE_QUEUE_ITEMS.map((item) => ({
    ...item,
    info: { ...item.info },
  }));
}

export async function loadSampleScan(): Promise<{ folder: string; summary: ScanSummary }> {
  const mode = getRuntimeMode();
  if (mode !== 'preview') {
    if (mode === 'electron-preload-error' || mode === 'browser-unsupported') {
      throw new Error(getUnavailableErrorMessage(mode));
    }
    return {
      folder: '',
      summary: {
        files: [],
        videoCount: 0,
        scannedCount: 0,
        unreadable: 0,
        cancelled: false,
      },
    };
  }
  return {
    folder: SAMPLE_SCAN_FOLDER,
    summary: {
      files: SAMPLE_SCAN_VIDEOS.map((v) => ({ ...v })),
      videoCount: SAMPLE_SCAN_VIDEOS.length,
      scannedCount: 18,
      unreadable: 0,
      cancelled: false,
    },
  };
}

// ---- Platform Bridge ----

export const electronBridge: ElectronAPI & {
  getPathForFile: (file: File) => string;
  getRuntimeMode: () => RuntimeMode;
  isElectronEnvironment: () => boolean;
  isInteractivePreview: () => boolean;
  probeBrowserFiles: (files: FileList | File[]) => Promise<ProbedBrowserFile[]>;
  loadSampleQueue: () => Promise<ProbedBrowserFile[]>;
  loadSampleScan: () => Promise<{ folder: string; summary: ScanSummary }>;
  disposePreviewTasks: () => void;
} = {
  getRuntimeMode,
  isElectronEnvironment,
  isInteractivePreview,
  probeBrowserFiles,
  loadSampleQueue,
  loadSampleScan,
  disposePreviewTasks,

  getPathForFile(file: File): string {
    if (getRuntimeMode() === 'electron') {
      try {
        const resolved = window.electronAPI.getPathForFile?.(file);
        if (resolved) return resolved;
      } catch {
        // Fallback to legacy Electron File.path property if webUtils throws
      }
      return (file as File & { path?: string }).path || '';
    }
    return '';
  },

  async getCpuCount(): Promise<number> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.getCpuCount();
    if (mode !== 'preview') return 4;
    return typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? Math.max(2, navigator.hardwareConcurrency)
      : 8;
  },

  async selectFile(): Promise<string | null> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.selectFile();
    return null;
  },

  async selectFiles(): Promise<string[]> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.selectFiles();
    return [];
  },

  async selectOutput(defaultName: string): Promise<string | null> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.selectOutput(defaultName);
    return null;
  },

  async probeFile(filePath: string): Promise<FileInfo | { error: string }> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.probeFile(filePath);
    if (mode !== 'preview') return { error: getUnavailableErrorMessage(mode) };

    const sample = SAMPLE_QUEUE_ITEMS.find((s) => s.path === filePath);
    if (sample) return { ...sample.info };

    const name = getBasename(filePath);
    if (!isSupportedVideoFile(name)) {
      return { error: `Unsupported file format: ${name}` };
    }
    return {
      duration: 60,
      width: 1920,
      height: 1080,
      size: 64_000_000,
      codec: 'h264',
      bitrate: 8_500_000,
      fps: 30,
      audioCodec: 'aac',
      audioBitrate: 160_000,
      audioChannels: 2,
      pixelFormat: 'yuv420p',
    };
  },

  async getRecommendations(
    files: { path: string; info?: FileInfo }[],
    qualityBias = 70
  ): Promise<FileAnalysis[]> {
    const mode = getRuntimeMode();
    if (mode === 'electron') {
      return window.electronAPI.getRecommendations(files, qualityBias);
    }
    if (mode !== 'preview') return [];
    return files.map((file) => buildPreviewRecommendation(file, qualityBias));
  },

  async startCompression(settings: CompressionSettings): Promise<void> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.startCompression(settings);
    if (mode !== 'preview') throw new Error(getUnavailableErrorMessage(mode));

    if (activeCompressionTask) {
      activeCompressionTask.cancel(true);
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const steps = [15, 35, 60, 85, 100];
    let stepIndex = 0;

    return new Promise<void>((resolve) => {
      const cleanup = () => {
        clearTrackedTimer(timerId);
        timerId = null;
        if (activeCompressionTask?.cancel === cancelTask) {
          activeCompressionTask = null;
        }
      };

      const cancelTask = (silent = false) => {
        if (cancelled) return;
        cancelled = true;
        cleanup();
        if (!silent) {
          for (const cb of completeListeners) {
            cb({ success: false, error: 'Cancelled' });
          }
        }
        resolve();
      };

      activeCompressionTask = { kind: 'single', cancel: cancelTask };

      const tick = () => {
        if (cancelled) return;
        if (stepIndex < steps.length) {
          const pct = steps[stepIndex++];
          for (const cb of progressListeners) {
            cb({
              percent: pct,
              fps: 112,
              speed: '3.7x',
              outputSize: formatPreviewMb((pct / 100) * 42_000_000),
              eta: pct >= 100 ? '0s' : `${Math.max(1, Math.round((100 - pct) / 25))}s`,
            });
          }
          timerId = scheduleTimer(tick, 140);
        } else {
          cleanup();
          for (const cb of completeListeners) {
            cb({ success: true, inputSize: 120_000_000, outputSize: 42_000_000 });
          }
          resolve();
        }
      };

      timerId = scheduleTimer(tick, 140);
    });
  },

  async startBatchCompression(
    files: BatchItem[],
    settings: CompressionSettings
  ): Promise<void> {
    const mode = getRuntimeMode();
    if (mode === 'electron') {
      return window.electronAPI.startBatchCompression(files, settings);
    }
    if (mode !== 'preview') throw new Error(getUnavailableErrorMessage(mode));

    if (activeCompressionTask) {
      activeCompressionTask.cancel(true);
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const results: BatchFileResult[] = [];
    let fileIdx = 0;
    const steps = [18, 45, 72, 100];
    let stepIdx = 0;

    return new Promise<void>((resolve) => {
      const cleanup = () => {
        clearTrackedTimer(timerId);
        timerId = null;
        if (activeCompressionTask?.cancel === cancelTask) {
          activeCompressionTask = null;
        }
      };

      const cancelTask = (silent = false) => {
        if (cancelled) return;
        cancelled = true;
        cleanup();
        if (!silent) {
          for (let i = fileIdx; i < files.length; i++) {
            results.push({
              path: files[i].path,
              success: false,
              error: 'Cancelled',
            });
          }
          for (const cb of batchCompleteListeners) {
            cb({ files: [...results] });
          }
        }
        resolve();
      };

      activeCompressionTask = { kind: 'batch', cancel: cancelTask };

      const tick = () => {
        if (cancelled) return;
        if (fileIdx >= files.length) {
          cleanup();
          for (const cb of batchCompleteListeners) {
            cb({ files: [...results] });
          }
          resolve();
          return;
        }

        const item = files[fileIdx];
        const inputSize = item.info?.size || 85_000_000;
        const isAlreadyEfficient =
          (item.info?.codec || '').toLowerCase() === 'hevc' && inputSize < 30_000_000;
        const pct = steps[stepIdx];
        const simulatedOutput = isAlreadyEfficient
          ? Math.round(inputSize * 1.07)
          : Math.round(inputSize * 0.42);

        for (const cb of batchProgressListeners) {
          cb({
            currentIndex: fileIdx,
            totalCount: files.length,
            currentFilePath: item.path,
            compression: {
              percent: pct,
              fps: 94,
              speed: '3.1x',
              outputSize: formatPreviewMb((pct / 100) * simulatedOutput),
              eta: pct >= 100 ? '0s' : `${Math.max(1, (steps.length - stepIdx) * 2)}s`,
            },
          });
        }

        stepIdx += 1;
        if (stepIdx >= steps.length) {
          results.push(
            isAlreadyEfficient
              ? {
                  path: item.path,
                  success: true,
                  inputSize,
                  outputSize: inputSize,
                  compressedSize: simulatedOutput,
                  originalKept: true,
                }
              : {
                  path: item.path,
                  success: true,
                  inputSize,
                  outputSize: simulatedOutput,
                  compressedSize: simulatedOutput,
                  originalKept: false,
                }
          );
          fileIdx += 1;
          stepIdx = 0;
        }

        timerId = scheduleTimer(tick, 130);
      };

      // Delay initial tick briefly so UI preparing state is observable before first progress event
      timerId = scheduleTimer(tick, 150);
    });
  },

  async cancelCompression(): Promise<void> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.cancelCompression();
    if (mode !== 'preview') return;
    if (activeCompressionTask) {
      activeCompressionTask.cancel(false);
    }
  },

  onProgress(callback: (progress: CompressionProgress) => void): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onProgress(callback);
    if (mode !== 'preview') return () => {};
    progressListeners.add(callback);
    return () => {
      progressListeners.delete(callback);
    };
  },

  onComplete(callback: (result: CompressionResult) => void): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onComplete(callback);
    if (mode !== 'preview') return () => {};
    completeListeners.add(callback);
    return () => {
      completeListeners.delete(callback);
    };
  },

  onBatchProgress(
    callback: (progress: {
      currentIndex: number;
      totalCount: number;
      currentFilePath: string;
      compression?: CompressionProgress;
    }) => void
  ): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onBatchProgress(callback);
    if (mode !== 'preview') return () => {};
    batchProgressListeners.add(callback);
    return () => {
      batchProgressListeners.delete(callback);
    };
  },

  onBatchComplete(callback: (result: { files: BatchFileResult[] }) => void): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onBatchComplete(callback);
    if (mode !== 'preview') return () => {};
    batchCompleteListeners.add(callback);
    return () => {
      batchCompleteListeners.delete(callback);
    };
  },

  async selectFolder(): Promise<string | null> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.selectFolder();
    return null;
  },

  async scanFolder(folderPath: string): Promise<ScanSummary> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.scanFolder(folderPath);
    if (mode !== 'preview') throw new Error(getUnavailableErrorMessage(mode));

    if (activeScanTask) {
      activeScanTask.cancel(true);
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const total = SAMPLE_SCAN_VIDEOS.length;
    let idx = 0;

    return new Promise<ScanSummary>((resolve) => {
      const cleanup = () => {
        clearTrackedTimer(timerId);
        timerId = null;
        if (activeScanTask?.cancel === cancelTask) {
          activeScanTask = null;
        }
      };

      const cancelTask = (silent = false) => {
        if (cancelled) return;
        cancelled = true;
        cleanup();
        resolve({
          files: silent ? [] : SAMPLE_SCAN_VIDEOS.slice(0, idx).map((v) => ({ ...v })),
          videoCount: idx,
          scannedCount: idx * 3,
          unreadable: 0,
          cancelled: true,
        });
      };

      activeScanTask = { cancel: cancelTask };

      const tick = () => {
        if (cancelled) return;
        if (idx < total) {
          const current = SAMPLE_SCAN_VIDEOS[idx];
          idx += 1;
          for (const cb of scanProgressListeners) {
            cb({
              scanned: idx * 3,
              total: total * 3,
              videoCount: idx,
              currentFile: current.relativePath,
            });
          }
          timerId = scheduleTimer(tick, 120);
        } else {
          cleanup();
          resolve({
            files: SAMPLE_SCAN_VIDEOS.map((v) => ({ ...v })),
            videoCount: total,
            scannedCount: total * 3,
            unreadable: 0,
            cancelled: false,
          });
        }
      };

      timerId = scheduleTimer(tick, 120);
    });
  },

  async cancelScan(): Promise<void> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.cancelScan();
    if (mode !== 'preview') return;
    if (activeScanTask) {
      activeScanTask.cancel(false);
    }
  },

  onScanProgress(callback: (progress: ScanProgress) => void): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onScanProgress(callback);
    if (mode !== 'preview') return () => {};
    scanProgressListeners.add(callback);
    return () => {
      scanProgressListeners.delete(callback);
    };
  },

  async startDownscale(
    files: { path: string; info?: FileInfo }[],
    target: ResolutionTarget
  ): Promise<void> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.startDownscale(files, target);
    if (mode !== 'preview') throw new Error(getUnavailableErrorMessage(mode));

    if (activeCompressionTask) {
      activeCompressionTask.cancel(true);
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const results: DownscaleFileResult[] = [];
    let fileIdx = 0;
    const steps = [25, 65, 100];
    let stepIdx = 0;

    return new Promise<void>((resolve) => {
      const cleanup = () => {
        clearTrackedTimer(timerId);
        timerId = null;
        if (activeCompressionTask?.cancel === cancelTask) {
          activeCompressionTask = null;
        }
      };

      const cancelTask = (silent = false) => {
        if (cancelled) return;
        cancelled = true;
        cleanup();
        if (!silent) {
          for (let i = fileIdx; i < files.length; i++) {
            results.push({
              path: files[i].path,
              outputPath: files[i].path,
              success: false,
              error: 'Cancelled',
            });
          }
          for (const cb of downscaleCompleteListeners) {
            cb({ files: [...results], target, cancelled: true });
          }
        }
        resolve();
      };

      activeCompressionTask = { kind: 'downscale', cancel: cancelTask };

      const tick = () => {
        if (cancelled) return;
        if (fileIdx >= files.length) {
          cleanup();
          for (const cb of downscaleCompleteListeners) {
            cb({ files: [...results], target, cancelled: false });
          }
          resolve();
          return;
        }

        const item = files[fileIdx];
        const inputSize = item.info?.size || 120_000_000;
        const outputSize = Math.round(inputSize * 0.45);
        const pct = steps[stepIdx];

        for (const cb of downscaleProgressListeners) {
          cb({
            currentIndex: fileIdx,
            totalCount: files.length,
            currentFilePath: item.path,
            compression: {
              percent: pct,
              fps: 88,
              speed: '2.9x',
              outputSize: formatPreviewMb((pct / 100) * outputSize),
              eta: pct >= 100 ? '0s' : `${Math.max(1, steps.length - stepIdx)}s`,
            },
          });
        }

        stepIdx += 1;
        if (stepIdx >= steps.length) {
          results.push({
            path: item.path,
            outputPath: item.path,
            success: true,
            inputSize,
            outputSize,
            originalKept: false,
          });
          fileIdx += 1;
          stepIdx = 0;
        }

        timerId = scheduleTimer(tick, 130);
      };

      timerId = scheduleTimer(tick, 140);
    });
  },

  onDownscaleProgress(callback: (progress: DownscaleProgress) => void): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onDownscaleProgress(callback);
    if (mode !== 'preview') return () => {};
    downscaleProgressListeners.add(callback);
    return () => {
      downscaleProgressListeners.delete(callback);
    };
  },

  onDownscaleComplete(callback: (result: DownscaleComplete) => void): () => void {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.onDownscaleComplete(callback);
    if (mode !== 'preview') return () => {};
    downscaleCompleteListeners.add(callback);
    return () => {
      downscaleCompleteListeners.delete(callback);
    };
  },

  async getFileSize(filePath: string): Promise<number> {
    const mode = getRuntimeMode();
    if (mode === 'electron') return window.electronAPI.getFileSize(filePath);
    if (mode !== 'preview') return 0;
    const sample = SAMPLE_QUEUE_ITEMS.find((s) => s.path === filePath);
    return sample ? sample.info.size : 64_000_000;
  },
};
