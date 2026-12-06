export interface CompressionSettings {
  inputPath: string;
  outputPath: string;
  codec: 'auto' | 'h265' | 'av1' | 'h264';
  quality: number;
  preset: 'slow' | 'medium' | 'fast';
  resolution: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p';
  audioMode: 'optimize' | 'copy' | 'remove';
  parallel: boolean;
  parallelJobs: number;
  hwAccel: boolean;
}

export interface CompressionProgress {
  percent: number;
  fps: number;
  speed: string;
  outputSize: string;
  eta: string;
  segmentInfo?: string;
}

export interface CompressionResult {
  success: boolean;
  outputSize?: number;
  inputSize?: number;
  error?: string;
}

export interface FileInfo {
  duration: number;
  width: number;
  height: number;
  size: number;
  codec: string;
  codecProfile?: string;
  bitrate: number;
  fps?: number;
  audioCodec?: string;
  audioBitrate?: number;
  audioChannels?: number;
  pixelFormat?: string;
}

export interface FileAnalysis {
  recommended: {
    codec: 'h265' | 'av1' | 'h264';
    quality: number;
    preset: 'slow' | 'medium' | 'fast';
    resolution: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p';
    audioMode: 'optimize' | 'copy' | 'remove';
    hwAccel: boolean;
  };
  estimatedReduction: number;
  willIncrease: boolean;
  reasoning: string;
  warnings: string[];
}

export interface BatchItem {
  path: string;
  outputPath: string;
  name: string;
  info?: FileInfo;
  recommendedCodec?: 'h265' | 'av1' | 'h264';
  recommendedQuality?: number;
  recommendedPreset?: 'slow' | 'medium' | 'fast';
  recommendedResolution?: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p';
  recommendedAudioMode?: 'optimize' | 'copy' | 'remove';
  recommendedHwAccel?: boolean;
}

export interface BatchFileResult {
  path: string;
  success: boolean;
  outputSize?: number;
  inputSize?: number;
  compressedSize?: number;
  error?: string;
  originalKept?: boolean;
}

export type ResolutionTarget = '2160p' | '1440p' | '1080p' | '720p' | '480p';

export interface ScannedVideo {
  path: string;
  name: string;
  relativePath: string;
  size: number;
  width: number;
  height: number;
  duration: number;
  codec: string;
  fps?: number;
  bitrate: number;
  audioBitrate?: number;
  audioCodec?: string;
}

export interface ScanSummary {
  files: ScannedVideo[];
  videoCount: number;
  scannedCount: number;
  unreadable: number;
  cancelled: boolean;
}

export interface ScanProgress {
  scanned: number;
  total: number;
  videoCount: number;
  currentFile: string;
}

export interface DownscaleProgress {
  currentIndex: number;
  totalCount: number;
  currentFilePath: string;
  compression?: CompressionProgress;
}

export interface DownscaleFileResult {
  path: string;
  outputPath: string;
  success: boolean;
  inputSize?: number;
  outputSize?: number;
  originalKept?: boolean;
  error?: string;
}

export interface DownscaleComplete {
  files: DownscaleFileResult[];
  target: ResolutionTarget;
  cancelled: boolean;
}

export interface DownscaleEstimate {
  above: boolean;
  shortSide: number;
  projectedSize: number;
  savingBytes: number;
  savingPercent: number;
}

export interface ElectronAPI {
  selectFolder: () => Promise<string | null>;
  scanFolder: (folderPath: string) => Promise<ScanSummary>;
  cancelScan: () => Promise<void>;
  onScanProgress: (callback: (progress: ScanProgress) => void) => () => void;
  startDownscale: (files: { path: string; info?: FileInfo }[], target: ResolutionTarget) => Promise<void>;
  onDownscaleProgress: (callback: (progress: DownscaleProgress) => void) => () => void;
  onDownscaleComplete: (callback: (result: DownscaleComplete) => void) => () => void;
  getCpuCount: () => Promise<number>;
  selectFile: () => Promise<string | null>;
  selectFiles: () => Promise<string[]>;
  selectOutput: (defaultName: string) => Promise<string | null>;
  probeFile: (filePath: string) => Promise<FileInfo | { error: string }>;
  startCompression: (settings: CompressionSettings) => Promise<void>;
  startBatchCompression: (files: BatchItem[], settings: CompressionSettings) => Promise<void>;
  cancelCompression: () => Promise<void>;
  onProgress: (callback: (progress: CompressionProgress) => void) => () => void;
  onComplete: (callback: (result: CompressionResult) => void) => () => void;
  onBatchProgress: (callback: (progress: { currentIndex: number; totalCount: number; currentFilePath: string; compression?: CompressionProgress }) => void) => () => void;
  onBatchComplete: (callback: (result: { files: BatchFileResult[] }) => void) => () => void;
  getFileSize: (filePath: string) => Promise<number>;
  getRecommendations: (files: { path: string; info?: FileInfo }[], qualityBias?: number) => Promise<FileAnalysis[]>;
  getPathForFile?: (file: File) => string;
}

export interface ScanPanelProps {
  onBusyChange?: (busy: boolean) => void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
