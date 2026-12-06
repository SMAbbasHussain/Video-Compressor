import React, { DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DropZone from './components/DropZone';
import ProgressCard from './components/ProgressCard';
import ScanPanel from './components/ScanPanel';
import SettingsPanel from './components/SettingsPanel';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  FOCUS_RING_CLASS,
  SegmentedControl,
  StatusBanner,
} from './components/ui/Primitives';
import {
  disposePreviewTasks,
  electronBridge,
  getRuntimeMode,
  ProbedBrowserFile,
} from './services/electronBridge';
import {
  BatchFileResult,
  BatchItem,
  CompressionProgress,
  CompressionSettings,
  FileAnalysis,
  FileInfo,
} from './types';
import {
  clampPercent,
  clampUnit,
  formatDuration,
  formatSize,
  getBasename,
  getDefaultOutputPath,
  isSupportedVideoFile,
  PRIMARY_VIDEO_EXTENSIONS,
} from './utils';

type FileStatus = 'pending' | 'processing' | 'done' | 'error';

interface QueueFile {
  path: string;
  outputPath: string;
  name: string;
  info?: FileInfo;
  analysis?: FileAnalysis;
  analysisQuality?: number;
  status: FileStatus;
  errMsg?: string;
}

type AppState = 'idle' | 'processing' | 'done';

const ACCEPT_VIDEO_EXTENSIONS = PRIMARY_VIDEO_EXTENSIONS.join(',');

const STATUS_BADGE: Record<
  FileStatus,
  { label: string; tone: 'neutral' | 'primary' | 'success' | 'danger' }
> = {
  pending: { label: 'Queued', tone: 'neutral' },
  processing: { label: 'Encoding', tone: 'primary' },
  done: { label: 'Done', tone: 'success' },
  error: { label: 'Failed', tone: 'danger' },
};

const CODEC_SHORT: Record<CompressionSettings['codec'], string> = {
  auto: 'Auto',
  h265: 'H.265',
  av1: 'AV1',
  h264: 'H.264',
};

const AUDIO_SHORT: Record<CompressionSettings['audioMode'], string> = {
  optimize: '96k AAC',
  copy: 'Copy audio',
  remove: 'No audio',
};

function CompressorMark() {
  return (
    <svg
      aria-hidden="true"
      className="h-6 w-6 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
    >
      <rect width="24" height="24" rx="5" fill="#18181c" />
      <rect
        x="0.75"
        y="0.75"
        width="22.5"
        height="22.5"
        rx="4.25"
        stroke="rgba(255,255,255,0.14)"
        strokeWidth="1.25"
      />
      <path
        d="M6.25 8.75h4.25M6.25 8.75V13M17.75 15.25H13.5M17.75 15.25V11"
        stroke="#f4f4f5"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="17.25" cy="6.75" r="2" fill="#e85925" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
      <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
    </svg>
  );
}

export default function App() {
  const runtimeMode = getRuntimeMode();
  const isPreview = runtimeMode === 'preview';
  const isPreloadError = runtimeMode === 'electron-preload-error';
  const isBrowserUnsupported = runtimeMode === 'browser-unsupported';
  const isActionBlocked = isPreloadError || isBrowserUnsupported;

  const [state, setState] = useState<AppState>('idle');
  const [mode, setMode] = useState<'compress' | 'scan'>('compress');
  const [scanBusy, setScanBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [queueDragging, setQueueDragging] = useState(false);
  const [queue, setQueue] = useState<QueueFile[]>([]);
  const [cpuCount, setCpuCount] = useState(4);
  const [settings, setSettings] = useState<CompressionSettings>({
    inputPath: '',
    outputPath: '',
    codec: 'av1',
    quality: 70,
    preset: 'fast',
    resolution: 'original',
    audioMode: 'copy',
    parallel: true,
    parallelJobs: 4,
    hwAccel: true,
  });
  const [progress, setProgress] = useState<CompressionProgress | null>(null);
  const [batchStep, setBatchStep] = useState(0);
  const [batchTotal, setBatchTotal] = useState(0);
  const [results, setResults] = useState<BatchFileResult[] | null>(null);
  const [previewBannerDismissed, setPreviewBannerDismissed] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const startTimeRef = useRef(0);
  const doneCountRef = useRef(0);
  const cancelRequestedRef = useRef(false);
  const queueRef = useRef<QueueFile[]>(queue);
  const settingsRef = useRef<CompressionSettings>(settings);
  const stateRef = useRef<AppState>(state);
  const isMountedRef = useRef(true);
  const addFilesInputRef = useRef<HTMLInputElement>(null);

  queueRef.current = queue;
  settingsRef.current = settings;
  stateRef.current = state;

  useEffect(() => {
    isMountedRef.current = true;
    if (isActionBlocked) {
      return () => {
        isMountedRef.current = false;
      };
    }

    electronBridge
      .getCpuCount()
      .then((count) => {
        if (!isMountedRef.current) return;
        const safeCount = Math.max(2, count || 2);
        setCpuCount(safeCount);
        setSettings((prev) => ({
          ...prev,
          parallelJobs: Math.max(2, Math.min(4, safeCount)),
        }));
      })
      .catch(() => {
        // Keep safe default CPU count if probe fails
      });

    const unsubs: Array<() => void> = [];

    unsubs.push(
      electronBridge.onProgress((p: CompressionProgress) => {
        setProgress(p);
      })
    );

    unsubs.push(
      electronBridge.onComplete((r) => {
        if (r.error === 'Cancelled') {
          setCancelling(false);
          setProgress(null);
        }
      })
    );

    unsubs.push(
      electronBridge.onBatchProgress((bp) => {
        const currentQueue = queueRef.current;
        const matchedIdx = bp.currentFilePath
          ? currentQueue.findIndex((f) => f.path === bp.currentFilePath)
          : -1;
        const fallbackIdx = doneCountRef.current + bp.currentIndex;
        const targetIdx =
          matchedIdx >= 0
            ? matchedIdx
            : fallbackIdx >= 0 && fallbackIdx < currentQueue.length
              ? fallbackIdx
              : -1;

        setBatchStep(bp.currentIndex);
        if (bp.totalCount > 0) {
          setBatchTotal(bp.totalCount);
        }

        if (targetIdx >= 0) {
          setQueue((prev) =>
            prev.map((f, i) => {
              if (i === targetIdx) {
                return f.status === 'processing'
                  ? f
                  : { ...f, status: 'processing' as FileStatus };
              }
              if (f.status === 'processing') {
                return { ...f, status: 'done' as FileStatus };
              }
              return f;
            })
          );
        }

        if (bp.compression) {
          setProgress(bp.compression);
        }
      })
    );

    unsubs.push(
      electronBridge.onBatchComplete((r: { files: BatchFileResult[] }) => {
        const hasCancel = r.files.some((f) => f.error === 'Cancelled');
        cancelRequestedRef.current = false;
        setCancelling(false);
        setResults(hasCancel ? null : r.files);
        setProgress(null);
        setQueue((prev) =>
          prev.map((f) => {
            const res = r.files.find((x) => x.path === f.path);
            if (!res) {
              return f.status === 'processing'
                ? { ...f, status: 'pending' as FileStatus }
                : f;
            }
            if (res.error === 'Cancelled') {
              return { ...f, status: 'pending' as FileStatus, errMsg: undefined };
            }
            return {
              ...f,
              status: res.success ? ('done' as FileStatus) : ('error' as FileStatus),
              errMsg: res.error,
            };
          })
        );
        setState(hasCancel ? 'idle' : 'done');
      })
    );

    return () => {
      isMountedRef.current = false;
      unsubs.forEach((unsub) => unsub());
      disposePreviewTasks();
    };
  }, [isActionBlocked]);

  // Refresh per-file auto recommendations (debounced) when quality or codec mode changes
  useEffect(() => {
    if (isActionBlocked || settings.codec !== 'auto' || stateRef.current === 'processing') {
      return;
    }

    const pendingWithInfo = queueRef.current.filter(
      (f) =>
        (f.status === 'pending' || f.status === 'error') &&
        Boolean(f.info) &&
        (!f.analysis || f.analysisQuality !== settings.quality)
    );
    if (pendingWithInfo.length === 0) return;

    const qualitySnapshot = settings.quality;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const recs = await electronBridge.getRecommendations(
          pendingWithInfo.map((f) => ({ path: f.path, info: f.info })),
          qualitySnapshot
        );
        if (
          cancelled ||
          !isMountedRef.current ||
          settingsRef.current.codec !== 'auto' ||
          settingsRef.current.quality !== qualitySnapshot
        ) {
          return;
        }
        const recByPath = new Map<string, FileAnalysis>();
        pendingWithInfo.forEach((f, idx) => {
          if (recs[idx]) recByPath.set(f.path, recs[idx]);
        });
        setQueue((prev) =>
          prev.map((f) => {
            const nextRec = recByPath.get(f.path);
            return nextRec
              ? { ...f, analysis: nextRec, analysisQuality: qualitySnapshot }
              : f;
          })
        );
      } catch {
        // Non-fatal: keep previous recommendations if refresh fails
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isActionBlocked, settings.codec, settings.quality]);

  const appendQueueItems = useCallback(
    async (
      probedItems: Array<{
        path: string;
        name: string;
        info: FileInfo;
      }>
    ) => {
      if (probedItems.length === 0) return;

      const existingPaths = new Set(queueRef.current.map((f) => f.path));
      const currentSettings = settingsRef.current;
      const targetCodec =
        currentSettings.codec === 'auto' ? 'av1' : currentSettings.codec;

      const newFiles: QueueFile[] = [];
      for (const item of probedItems) {
        if (!item.path || !item.info || existingPaths.has(item.path)) continue;
        existingPaths.add(item.path);
        newFiles.push({
          path: item.path,
          outputPath: getDefaultOutputPath(item.path, targetCodec),
          name: item.name || getBasename(item.path),
          info: item.info,
          status: 'pending',
        });
      }

      if (newFiles.length === 0) return;

      if (stateRef.current === 'done') {
        setState('idle');
        setResults(null);
      }

      setQueue((prev) => {
        const seen = new Set(prev.map((f) => f.path));
        const uniqueNew = newFiles.filter((nf) => !seen.has(nf.path));
        return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev;
      });

      const qualitySnapshot = settingsRef.current.quality;
      try {
        const recs = await electronBridge.getRecommendations(
          newFiles.map((f) => ({ path: f.path, info: f.info })),
          qualitySnapshot
        );
        if (!isMountedRef.current || settingsRef.current.quality !== qualitySnapshot) {
          return;
        }
        const recByPath = new Map<string, FileAnalysis>();
        newFiles.forEach((f, idx) => {
          if (recs[idx]) recByPath.set(f.path, recs[idx]);
        });
        setQueue((prev) =>
          prev.map((f) => {
            const rec = recByPath.get(f.path);
            return rec
              ? { ...f, analysis: rec, analysisQuality: qualitySnapshot }
              : f;
          })
        );
      } catch {
        // Non-fatal: queue items remain ready for encoding even without preview analysis
      }
    },
    []
  );

  const addFiles = useCallback(
    async (paths?: string[]) => {
      if (isActionBlocked || stateRef.current === 'processing') return;

      if (!paths && isPreview) {
        addFilesInputRef.current?.click();
        return;
      }

      try {
        const filePaths = paths ?? (await electronBridge.selectFiles());
        if (!filePaths || filePaths.length === 0) return;

        const existingPaths = new Set(queueRef.current.map((f) => f.path));
        const uniquePaths = Array.from(new Set(filePaths)).filter(
          (p) => Boolean(p) && !existingPaths.has(p)
        );
        if (uniquePaths.length === 0) return;

        const supportedPaths: string[] = [];
        const skippedUnsupported: string[] = [];
        for (const p of uniquePaths) {
          if (isSupportedVideoFile(p)) {
            supportedPaths.push(p);
          } else {
            skippedUnsupported.push(getBasename(p));
          }
        }

        const probedResults = await Promise.all(
          supportedPaths.map(async (p) => {
            try {
              const info = await electronBridge.probeFile(p);
              if (!info || 'error' in info) {
                return {
                  ok: false as const,
                  name: getBasename(p),
                  reason: info && 'error' in info ? info.error : 'Unable to probe video metadata',
                };
              }
              if (
                !info.width ||
                !info.height ||
                !Number.isFinite(info.duration) ||
                info.duration <= 0
              ) {
                return {
                  ok: false as const,
                  name: getBasename(p),
                  reason: 'Missing valid video stream or duration',
                };
              }
              return {
                ok: true as const,
                item: {
                  path: p,
                  name: getBasename(p),
                  info: info as FileInfo,
                },
              };
            } catch (err) {
              return {
                ok: false as const,
                name: getBasename(p),
                reason:
                  err instanceof Error ? err.message : 'Unable to probe video metadata',
              };
            }
          })
        );

        const validItems: ProbedBrowserFile[] = [];
        const failedProbeMessages: string[] = [];
        for (const res of probedResults) {
          if (res.ok) {
            validItems.push(res.item);
          } else {
            failedProbeMessages.push(`${res.name} (${res.reason})`);
          }
        }

        if (validItems.length > 0) {
          await appendQueueItems(validItems);
        }

        if (skippedUnsupported.length > 0 || failedProbeMessages.length > 0) {
          const totalSkipped = skippedUnsupported.length + failedProbeMessages.length;
          const details: string[] = [];
          if (skippedUnsupported.length > 0) {
            details.push(`Unsupported format: ${skippedUnsupported.join(', ')}`);
          }
          if (failedProbeMessages.length > 0) {
            details.push(`Could not read: ${failedProbeMessages.join(', ')}`);
          }
          setErrorBanner(
            `Skipped ${totalSkipped} ${totalSkipped === 1 ? 'file' : 'files'} — ${details.join('. ')}.`
          );
        } else if (validItems.length > 0) {
          setErrorBanner(null);
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Could not add files: ${err.message}`
            : 'Could not add selected video files.'
        );
      }
    },
    [appendQueueItems, isActionBlocked, isPreview]
  );

  const handleBrowserFiles = useCallback(
    async (files: File[]) => {
      if (isActionBlocked || stateRef.current === 'processing' || files.length === 0) {
        return;
      }
      try {
        const skippedNames = files
          .filter((file) => !isSupportedVideoFile(file.name))
          .map((file) => file.name);
        const probedRaw: ProbedBrowserFile[] = await electronBridge.probeBrowserFiles(files);
        const invalidProbedNames: string[] = [];
        const probed = probedRaw.filter((item) => {
          const valid =
            Boolean(item.info) &&
            item.info.width > 0 &&
            item.info.height > 0 &&
            Number.isFinite(item.info.duration) &&
            item.info.duration > 0;
          if (!valid) {
            invalidProbedNames.push(item.name || getBasename(item.path));
          }
          return valid;
        });
        const allRejectedNames = [...skippedNames, ...invalidProbedNames];

        if (probed.length > 0) {
          await appendQueueItems(probed);
        }

        if (probed.length === 0) {
          setErrorBanner(
            allRejectedNames.length > 0
              ? `Skipped unsupported or unreadable ${allRejectedNames.length === 1 ? 'file' : 'files'}: ${allRejectedNames.join(', ')}. Supported formats: MP4, MKV, MOV, AVI, WebM, FLV, WMV, M4V.`
              : 'No supported video files were found. Supported formats: MP4, MKV, MOV, AVI, WebM, FLV, WMV, M4V.'
          );
        } else if (allRejectedNames.length > 0) {
          setErrorBanner(
            `Skipped ${allRejectedNames.length} unsupported or unreadable ${allRejectedNames.length === 1 ? 'file' : 'files'}: ${allRejectedNames.join(', ')}.`
          );
        } else {
          setErrorBanner(null);
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Failed to load files: ${err.message}`
            : 'Failed to inspect selected browser files.'
        );
      }
    },
    [appendQueueItems, isActionBlocked]
  );

  const handleLoadSampleQueue = useCallback(async () => {
    if (isActionBlocked || stateRef.current === 'processing') return;
    try {
      const sampleItems = await electronBridge.loadSampleQueue();
      await appendQueueItems(sampleItems);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Could not load sample queue: ${err.message}`
          : 'Could not load sample queue.'
      );
    }
  }, [appendQueueItems, isActionBlocked]);

  const handleAddFilesInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      if (files.length > 0) {
        void handleBrowserFiles(files);
      }
      e.target.value = '';
    },
    [handleBrowserFiles]
  );

  const removeFile = useCallback((path: string) => {
    setQueue((prev) => prev.filter((f) => f.path !== path));
    if (stateRef.current === 'done') {
      setState('idle');
      setResults(null);
    }
  }, []);

  const handleDrop = useCallback(
    (filePaths?: string[]) => {
      void addFiles(filePaths);
    },
    [addFiles]
  );

  // Allow dropping additional files directly onto the populated queue panel
  const handleQueueDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (isActionBlocked || stateRef.current === 'processing') return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!queueDragging) setQueueDragging(true);
    },
    [isActionBlocked, queueDragging]
  );

  const handleQueueDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setQueueDragging(false);
  }, []);

  const handleQueueDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setQueueDragging(false);
      if (isActionBlocked || stateRef.current === 'processing') return;
      const dropped = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (dropped.length === 0) return;

      if (runtimeMode === 'electron') {
        const resolvedPaths = dropped
          .map((file) => electronBridge.getPathForFile(file))
          .filter(Boolean);
        if (resolvedPaths.length > 0) {
          void addFiles(resolvedPaths);
        }
      } else if (runtimeMode === 'preview') {
        void handleBrowserFiles(dropped);
      }
    },
    [addFiles, handleBrowserFiles, isActionBlocked, runtimeMode]
  );

  const handleStart = useCallback(async () => {
    if (isActionBlocked || scanBusy) return;
    const currentQueue = queueRef.current;
    if (currentQueue.length === 0) return;

    const pendingQueue = currentQueue.filter(
      (f) => f.status === 'pending' || (f.status === 'error' && Boolean(f.info))
    );
    if (pendingQueue.length === 0) return;

    cancelRequestedRef.current = false;
    setCancelling(false);
    setErrorBanner(null);
    setState('processing');
    setProgress(null);
    startTimeRef.current = Date.now();
    doneCountRef.current = currentQueue.filter((f) => f.status === 'done').length;
    setBatchStep(0);
    setBatchTotal(pendingQueue.length);

    try {
      const recByPath = new Map<string, FileAnalysis>();
      for (const f of pendingQueue) {
        if (f.analysis && f.analysisQuality === settings.quality) {
          recByPath.set(f.path, f.analysis);
        }
      }

      if (settings.codec === 'auto') {
        const toAnalyze = pendingQueue.filter(
          (f) => !f.analysis || f.analysisQuality !== settings.quality
        );
        if (toAnalyze.length > 0) {
          const freshRecs = await electronBridge.getRecommendations(
            toAnalyze.map((f) => ({ path: f.path, info: f.info })),
            settings.quality
          );
          if (!isMountedRef.current) return;
          if (cancelRequestedRef.current) {
            cancelRequestedRef.current = false;
            setCancelling(false);
            setProgress(null);
            setState('idle');
            return;
          }
          toAnalyze.forEach((f, idx) => {
            if (freshRecs[idx]) {
              recByPath.set(f.path, freshRecs[idx]);
            }
          });
          setQueue((prev) =>
            prev.map((f) => {
              const rec = recByPath.get(f.path);
              return rec
                ? { ...f, analysis: rec, analysisQuality: settings.quality }
                : f;
            })
          );
        }
      }

      if (cancelRequestedRef.current) {
        cancelRequestedRef.current = false;
        setCancelling(false);
        setProgress(null);
        setState('idle');
        return;
      }

      const batchItems: BatchItem[] = pendingQueue.map((f) => {
        const rec =
          settings.codec === 'auto' ? recByPath.get(f.path)?.recommended : undefined;
        const effectiveCodec = rec
          ? rec.codec
          : settings.codec === 'auto'
            ? 'av1'
            : settings.codec;
        const item: BatchItem = {
          path: f.path,
          outputPath: getDefaultOutputPath(f.path, effectiveCodec),
          name: f.name,
          info: f.info,
        };
        if (rec) {
          item.recommendedCodec = rec.codec;
          item.recommendedQuality = rec.quality;
          item.recommendedPreset = rec.preset;
          item.recommendedResolution = rec.resolution;
          item.recommendedAudioMode = rec.audioMode;
          item.recommendedHwAccel = rec.hwAccel;
        }
        return item;
      });

      const finalSettings: CompressionSettings =
        settings.codec === 'auto' ? { ...settings, codec: 'av1' } : settings;
      await electronBridge.startBatchCompression(batchItems, finalSettings);
    } catch (err) {
      const wasCancelled = cancelRequestedRef.current;
      cancelRequestedRef.current = false;
      setCancelling(false);
      setProgress(null);
      setState('idle');
      setQueue((prev) =>
        prev.map((f) =>
          f.status === 'processing' ? { ...f, status: 'pending' as FileStatus } : f
        )
      );
      if (!wasCancelled) {
        setErrorBanner(
          err instanceof Error
            ? `Compression could not start: ${err.message}`
            : 'Compression failed to start.'
        );
      }
    }
  }, [isActionBlocked, scanBusy, settings]);

  const handleCancel = useCallback(async () => {
    cancelRequestedRef.current = true;
    setCancelling(true);
    try {
      await electronBridge.cancelCompression();
    } catch {
      cancelRequestedRef.current = false;
      setCancelling(false);
      setProgress(null);
      setState('idle');
    }
  }, []);

  const handleReset = useCallback(() => {
    cancelRequestedRef.current = false;
    setCancelling(false);
    setState('idle');
    setQueue([]);
    setProgress(null);
    setResults(null);
    doneCountRef.current = 0;
    setBatchStep(0);
    setBatchTotal(0);
    setErrorBanner(null);
  }, []);

  const handleCompressMore = useCallback(async () => {
    if (isActionBlocked || scanBusy) return;
    handleReset();
    if (isPreview) {
      addFilesInputRef.current?.click();
      return;
    }
    try {
      const filePaths = await electronBridge.selectFiles();
      if (filePaths && filePaths.length > 0) {
        await addFiles(filePaths);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Could not open file picker: ${err.message}`
          : 'Could not open file picker.'
      );
    }
  }, [addFiles, handleReset, isActionBlocked, isPreview, scanBusy]);

  const updateSetting = useCallback(
    <K extends keyof CompressionSettings>(key: K, value: CompressionSettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
      if (key === 'codec') {
        const targetCodec = value === 'auto' ? 'av1' : String(value);
        setQueue((prev) =>
          prev.map((f) =>
            f.status === 'pending' || (f.status === 'error' && Boolean(f.info))
              ? { ...f, outputPath: getDefaultOutputPath(f.path, targetCodec) }
              : f
          )
        );
      } else if (key === 'quality') {
        setQueue((prev) =>
          prev.map((f) =>
            (f.status === 'pending' || f.status === 'error') && f.analysisQuality !== value
              ? { ...f, analysis: undefined, analysisQuality: undefined }
              : f
          )
        );
      }
    },
    []
  );

  const totalInputSize = useMemo(
    () => queue.reduce((sum, f) => sum + (f.info?.size || 0), 0),
    [queue]
  );

  const doneCount = useMemo(
    () => queue.filter((f) => f.status === 'done').length,
    [queue]
  );

  const pendingCount = useMemo(
    () =>
      queue.filter(
        (f) => f.status === 'pending' || (f.status === 'error' && Boolean(f.info))
      ).length,
    [queue]
  );

  const currentProcessingFile = useMemo(
    () => queue.find((f) => f.status === 'processing'),
    [queue]
  );

  const effectiveBatchTotal = batchTotal > 0 ? batchTotal : pendingCount || queue.length;
  const overallBatchTotal = doneCountRef.current + effectiveBatchTotal;
  const overallBatchStep = doneCountRef.current + batchStep;
  const sessionProgress =
    state === 'processing' && effectiveBatchTotal > 0
      ? clampUnit(
          (batchStep + clampPercent(progress?.percent || 0) / 100) / effectiveBatchTotal
        )
      : 0;
  const totalProgress =
    state === 'processing' && overallBatchTotal > 0
      ? clampUnit(
          (overallBatchStep + clampPercent(progress?.percent || 0) / 100) /
            overallBatchTotal
        )
      : 0;
  const elapsedSeconds =
    startTimeRef.current > 0 ? Math.max(0, (Date.now() - startTimeRef.current) / 1000) : 0;
  const totalEta =
    state === 'processing' &&
    progress !== null &&
    sessionProgress > 0.01 &&
    sessionProgress < 1 &&
    elapsedSeconds > 0.5
      ? formatDuration(Math.max(0, (elapsedSeconds / sessionProgress) * (1 - sessionProgress)))
      : undefined;

  const batchSummaryStats = useMemo(() => {
    if (!results) return null;
    const succeeded = results.filter((r) => r.success);
    const failed = results.filter((r) => !r.success);
    const keptOriginal = succeeded.filter((r) => r.originalKept);
    const successInputSize = succeeded.reduce((sum, r) => sum + (r.inputSize || 0), 0);
    const successOutputSize = succeeded.reduce((sum, r) => sum + (r.outputSize || 0), 0);
    const reductionPct =
      successInputSize > 0
        ? (1 - successOutputSize / successInputSize) * 100
        : 0;

    return {
      total: results.length,
      succeededCount: succeeded.length,
      failedCount: failed.length,
      keptOriginalCount: keptOriginal.length,
      successInputSize,
      successOutputSize,
      reductionPct,
    };
  }, [results]);

  const recipeSummary = [
    CODEC_SHORT[settings.codec],
    `Q${settings.quality}`,
    settings.preset.charAt(0).toUpperCase() + settings.preset.slice(1),
    settings.resolution === 'original' ? 'Original res' : settings.resolution,
    AUDIO_SHORT[settings.audioMode],
  ].join(' · ');

  return (
    <div className="min-h-screen bg-surface-950 text-surface-50 flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2.5 focus:left-3 focus:z-50 focus:px-3 focus:py-1.5 focus:rounded-md focus:bg-surface-50 focus:text-surface-950 focus:text-xs focus:font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        Skip to content
      </a>

      <header className="border-b border-white/[0.07] bg-surface-950">
        <div className="max-w-5xl mx-auto w-full px-4 sm:px-5 h-12 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CompressorMark />
            <h1 className="text-[15px] font-semibold tracking-[-0.02em] text-surface-50 truncate">
              Compressor
            </h1>
          </div>

          <SegmentedControl
            role="tablist"
            ariaLabel="Workspace mode"
            size="sm"
            value={mode}
            disabled={isActionBlocked}
            onChange={(nextMode) => {
              if (isActionBlocked) return;
              if (nextMode === 'scan' && state === 'processing') return;
              if (nextMode === 'compress' && scanBusy) return;
              setMode(nextMode);
            }}
            options={[
              { value: 'compress', label: 'Compress', disabled: scanBusy },
              {
                value: 'scan',
                label: 'Scan folder',
                disabled: state === 'processing',
              },
            ]}
          />
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 max-w-5xl mx-auto w-full px-4 sm:px-5 py-3.5 flex flex-col gap-3 focus:outline-none"
      >
        {isPreloadError && (
          <StatusBanner
            tone="danger"
            role="alert"
            compact
            title="Desktop bridge unavailable"
          >
            Electron started without its preload API. Restart the desktop app to enable encoding and folder scanning.
          </StatusBanner>
        )}

        {isBrowserUnsupported && (
          <StatusBanner
            tone="warning"
            role="status"
            compact
            title="Desktop app required"
          >
            Open the desktop Electron app to compress or scan local video files.
          </StatusBanner>
        )}

        {isPreview && !previewBannerDismissed && (
          <StatusBanner
            tone="info"
            role="status"
            compact
            onDismiss={() => setPreviewBannerDismissed(true)}
            dismissLabel="Dismiss preview notice"
            action={
              mode === 'compress' && queue.length === 0 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={state === 'processing' || scanBusy}
                  onClick={() => void handleLoadSampleQueue()}
                >
                  Load sample queue
                </Button>
              ) : undefined
            }
          >
            <span className="text-surface-200 font-medium">Preview mode</span>
            <span className="text-surface-400">
              {' '}— simulated locally, no files modified on disk.
            </span>
          </StatusBanner>
        )}

        {errorBanner && (
          <StatusBanner
            tone="danger"
            role="alert"
            compact
            onDismiss={() => setErrorBanner(null)}
            dismissLabel="Dismiss error message"
          >
            {errorBanner}
          </StatusBanner>
        )}

        <input
          ref={addFilesInputRef}
          type="file"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          multiple
          accept={`video/*,${ACCEPT_VIDEO_EXTENSIONS}`}
          onChange={handleAddFilesInputChange}
        />

        <div
          role="tabpanel"
          aria-label="Compress workspace"
          className={mode === 'compress' ? 'flex-1 flex flex-col gap-3.5' : 'hidden'}
        >
          {queue.length === 0 ? (
            <DropZone
              variant="full"
              disabled={isActionBlocked}
              onFileSelect={handleDrop}
              onBrowserFilesSelect={(files) => void handleBrowserFiles(files)}
            />
          ) : (
            <>
              <div className="flex-1 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_316px] lg:grid-cols-[minmax(0,1fr)_348px] gap-3.5 items-stretch">
                {/* Left pane: Queue + live progress / completion summary */}
                <div className="min-w-0 flex flex-col gap-3">
                  <Card
                    onDragOver={handleQueueDragOver}
                    onDragLeave={handleQueueDragLeave}
                    onDrop={handleQueueDrop}
                    className={[
                      'relative flex-1 flex flex-col transition-[border-color] duration-150',
                      queueDragging ? 'border-primary-500' : '',
                    ].join(' ')}
                  >
                    <CardHeader>
                      <div className="flex items-baseline gap-2.5 flex-wrap">
                        <h2 className="text-[13px] font-medium text-surface-100">
                          Queue
                        </h2>
                        <span className="font-mono text-xs text-surface-400 tabular-nums">
                          {queue.length} {queue.length === 1 ? 'file' : 'files'}
                          {totalInputSize > 0 ? ` · ${formatSize(totalInputSize)}` : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={state === 'processing' || isActionBlocked || scanBusy}
                          onClick={() => void addFiles()}
                        >
                          Add files
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={state === 'processing' || isActionBlocked}
                          onClick={handleReset}
                        >
                          Clear
                        </Button>
                      </div>
                    </CardHeader>

                    <div className="flex-1 divide-y divide-white/[0.06] max-h-[420px] overflow-y-auto dark-scrollbar">
                      {queue.map((f) => {
                        const displayName = f.name || getBasename(f.path);
                        const badgeMeta = STATUS_BADGE[f.status];

                        return (
                          <div
                            key={f.path}
                            className={[
                              'px-4 py-3 transition-colors duration-150 border-l-2',
                              f.status === 'processing'
                                ? 'border-l-primary-500 bg-primary-500/[0.05]'
                                : 'border-l-transparent hover:bg-white/[0.02]',
                            ].join(' ')}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex-1 min-w-0">
                                <p
                                  className="text-[13px] font-medium text-surface-100 truncate"
                                  title={f.path}
                                >
                                  {displayName}
                                </p>
                                {f.info && (
                                  <p className="font-mono text-[11px] text-surface-400 mt-0.5 tabular-nums truncate">
                                    {f.info.width}×{f.info.height} · {formatSize(f.info.size)} ·{' '}
                                    {formatDuration(f.info.duration)}
                                    {f.info.codec ? ` · ${f.info.codec.toUpperCase()}` : ''}
                                    {f.info.fps ? ` · ${f.info.fps.toFixed(0)} fps` : ''}
                                  </p>
                                )}
                                {f.errMsg && (
                                  <p className="text-xs text-[#f89696] mt-1">{f.errMsg}</p>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <Badge tone={badgeMeta.tone} dot>
                                  {badgeMeta.label}
                                </Badge>
                                {state !== 'processing' && (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${displayName}`}
                                    title={`Remove ${displayName}`}
                                    onClick={() => removeFile(f.path)}
                                    className={[
                                      'min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-md',
                                      'text-surface-400 hover:text-[#fca5a5] hover:bg-[#ef6b6b]/[0.12]',
                                      'transition-colors duration-150 touch-manipulation',
                                      FOCUS_RING_CLASS,
                                    ].join(' ')}
                                  >
                                    <CloseIcon />
                                  </button>
                                )}
                              </div>
                            </div>

                            {f.analysis && settings.codec === 'auto' && f.status === 'pending' && (
                              <div className="mt-2 flex items-center gap-2 flex-wrap">
                                <Badge tone={f.analysis.willIncrease ? 'warning' : 'success'}>
                                  {f.analysis.willIncrease
                                    ? `+${Math.round(
                                        Math.abs(f.analysis.estimatedReduction) * 100
                                      )}% larger`
                                    : `-${Math.round(f.analysis.estimatedReduction * 100)}% est.`}
                                </Badge>
                                <span className="text-xs text-surface-400">
                                  {f.analysis.reasoning}
                                </span>
                                {f.analysis.warnings.map((w, wi) => (
                                  <span key={wi} className="text-xs text-[#f0be6e]">
                                    {w}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {state !== 'processing' && !isActionBlocked && (
                      <div className="mt-auto px-4 py-2 border-t border-white/[0.06] bg-surface-950/35 flex items-center justify-between gap-2 text-[11px] text-surface-400">
                        <span>Drop more videos here to append to queue</span>
                        <span className="font-mono hidden sm:inline">MP4 · MKV · MOV · WebM</span>
                      </div>
                    )}

                    {queueDragging && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-surface-950/80 border border-primary-500 rounded-[10px] flex items-center justify-center"
                      >
                        <span className="text-[13px] font-medium text-surface-50">
                          Release to add videos to queue
                        </span>
                      </div>
                    )}
                  </Card>

                  {state === 'processing' && (
                    <ProgressCard
                      progress={progress}
                      cancelling={cancelling}
                      onCancel={() => void handleCancel()}
                      batchInfo={
                        effectiveBatchTotal > 0
                          ? `${Math.min(overallBatchStep + 1, overallBatchTotal)}/${overallBatchTotal}`
                          : undefined
                      }
                      currentFileName={
                        currentProcessingFile
                          ? getBasename(currentProcessingFile.path)
                          : undefined
                      }
                      totalEta={totalEta}
                      overallPercent={totalProgress * 100}
                    />
                  )}

                  {state === 'done' && results && batchSummaryStats && (
                    <Card
                      role="status"
                      aria-live="polite"
                      className={
                        batchSummaryStats.failedCount > 0
                          ? 'border-[#e5a94c]/30'
                          : 'border-[#5cc993]/25'
                      }
                    >
                      <CardHeader>
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            aria-hidden="true"
                            className={[
                              'h-2 w-2 rounded-full shrink-0',
                              batchSummaryStats.failedCount > 0
                                ? 'bg-[#e5a94c]'
                                : 'bg-[#5cc993]',
                            ].join(' ')}
                          />
                          <h3 className="text-[13px] font-medium text-surface-50">
                            {batchSummaryStats.failedCount > 0
                              ? 'Batch finished with warnings'
                              : 'Batch complete'}
                          </h3>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={isActionBlocked || scanBusy}
                            onClick={() => void handleCompressMore()}
                          >
                            Compress more
                          </Button>
                          <Button variant="ghost" size="sm" onClick={handleReset}>
                            Clear
                          </Button>
                        </div>
                      </CardHeader>

                      <div className="px-4 py-3 space-y-2.5">
                        <div className="flex items-baseline justify-between gap-2 flex-wrap">
                          <p className="font-mono text-xs text-surface-200 tabular-nums">
                            {batchSummaryStats.succeededCount}/{batchSummaryStats.total} succeeded
                            {batchSummaryStats.failedCount > 0 &&
                              ` · ${batchSummaryStats.failedCount} failed`}
                            {batchSummaryStats.keptOriginalCount > 0 &&
                              ` · ${batchSummaryStats.keptOriginalCount} kept original`}
                          </p>
                          {batchSummaryStats.successInputSize > 0 &&
                            batchSummaryStats.successOutputSize > 0 && (
                              <p className="font-mono text-xs text-[#7ad9a8] tabular-nums">
                                {formatSize(batchSummaryStats.successInputSize)} →{' '}
                                {formatSize(batchSummaryStats.successOutputSize)}{' '}
                                {`(-${batchSummaryStats.reductionPct.toFixed(1)}%)`}
                              </p>
                            )}
                        </div>

                        {isPreview && (
                          <p className="text-[11px] text-surface-400">
                            Simulated preview — no files modified on disk.
                          </p>
                        )}

                        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06] pt-1 max-h-36 overflow-y-auto dark-scrollbar">
                          {results.map((r) => {
                            const fileName = getBasename(r.path);
                            const keptOriginal = r.success && r.originalKept;
                            return (
                              <div
                                key={r.path}
                                className="py-1.5 flex items-baseline justify-between gap-3 text-xs"
                              >
                                <span className="text-surface-200 truncate min-w-0">
                                  {fileName}
                                </span>
                                <span
                                  className={[
                                    'font-mono text-[11px] shrink-0 tabular-nums',
                                    r.success
                                      ? keptOriginal
                                        ? 'text-[#f0be6e]'
                                        : 'text-[#7ad9a8]'
                                      : 'text-[#f89696]',
                                  ].join(' ')}
                                >
                                  {r.success
                                    ? keptOriginal
                                      ? `Original kept (${formatSize(r.compressedSize || 0)} > ${formatSize(r.inputSize || 0)})`
                                      : `${formatSize(r.inputSize || 0)} → ${formatSize(r.outputSize || 0)}`
                                    : r.error || 'Encoding failed'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </Card>
                  )}
                </div>

                {/* Right pane: Unified Encoding Inspector */}
                <div className="min-w-0">
                  <SettingsPanel
                    settings={settings}
                    onChange={updateSetting}
                    cpuCount={cpuCount}
                    includeQuality
                    disabled={state === 'processing' || isActionBlocked}
                  />
                </div>
              </div>

              {/* Anchored Studio Action Bar */}
              {state === 'idle' && (
                <div className="studio-panel rounded-[10px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-surface-200 truncate">
                      {recipeSummary}
                    </p>
                    <p className="text-[11px] text-surface-400 mt-0.5">
                      Saves alongside original; replaces source only if output is smaller.
                    </p>
                  </div>

                  <Button
                    variant="primary"
                    size="md"
                    disabled={isActionBlocked || scanBusy || pendingCount === 0}
                    onClick={() => void handleStart()}
                    className="w-full sm:w-auto tabular-nums px-4 min-h-[36px]"
                  >
                    {pendingCount === 0
                      ? 'All files compressed'
                      : doneCount > 0
                        ? `Compress remaining (${pendingCount})`
                        : `Compress ${pendingCount} ${
                            pendingCount === 1 ? 'file' : 'files'
                          }`}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        <div
          role="tabpanel"
          aria-label="Scan folder workspace"
          className={mode === 'scan' ? 'flex-1 flex flex-col gap-3.5' : 'hidden'}
        >
          <ScanPanel onBusyChange={setScanBusy} />
        </div>
      </main>
    </div>
  );
}
