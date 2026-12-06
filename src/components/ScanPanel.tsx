import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DownscaleComplete,
  DownscaleProgress,
  ResolutionTarget,
  ScanPanelProps,
  ScanProgress,
  ScanSummary,
} from '../types';
import {
  clampPercent,
  estimateDownscale,
  formatDuration,
  formatSize,
  getBasename,
  RESOLUTION_TARGETS,
  TARGET_HEIGHTS,
} from '../utils';
import { electronBridge } from '../services/electronBridge';
import {
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  FOCUS_RING_CLASS,
  ProgressBar,
  StatusBanner,
} from './ui/Primitives';

const THRESHOLD_INFO: Record<ResolutionTarget, string> = {
  '2160p': '4K',
  '1440p': 'QHD',
  '1080p': 'FHD',
  '720p': 'HD',
  '480p': 'SD',
};

type SortKey = 'saving' | 'size' | 'resolution';

const SORT_LABELS: Record<SortKey, string> = {
  saving: 'Saving',
  size: 'Size',
  resolution: 'Resolution',
};

const SORT_KEYS: ReadonlyArray<SortKey> = ['saving', 'size', 'resolution'];

function RemoveIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 20 20"
      fill="currentColor"
    >
      <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
    </svg>
  );
}

export function ScanPanel({ onBusyChange }: ScanPanelProps = {}) {
  const runtimeMode = electronBridge.getRuntimeMode();
  const isPreview = runtimeMode === 'preview';
  const isPreloadError = runtimeMode === 'electron-preload-error';
  const isBrowserUnsupported = runtimeMode === 'browser-unsupported';
  const isRuntimeBlocked = isPreloadError || isBrowserUnsupported;

  const folderInputId = useId();
  const folderHintId = useId();
  const sortGroupLabelId = useId();

  const [folder, setFolder] = useState<string | null>(null);
  const [target, setTarget] = useState<ResolutionTarget>('1080p');
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [scan, setScan] = useState<ScanSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [downscaledPaths, setDownscaledPaths] = useState<Set<string>>(() => new Set());
  const [sortKey, setSortKey] = useState<SortKey>('saving');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [downscaling, setDownscaling] = useState(false);
  const [cancellingDownscale, setCancellingDownscale] = useState(false);
  const [dsProgress, setDsProgress] = useState<DownscaleProgress | null>(null);
  const [dsResults, setDsResults] = useState<DownscaleComplete | null>(null);
  const [confirmingDownscale, setConfirmingDownscale] = useState(false);

  const scanningRef = useRef(false);
  const downscalingRef = useRef(false);
  const onBusyChangeRef = useRef(onBusyChange);
  scanningRef.current = scanning;
  downscalingRef.current = downscaling;
  onBusyChangeRef.current = onBusyChange;

  useEffect(() => {
    onBusyChange?.(scanning || downscaling);
  }, [onBusyChange, scanning, downscaling]);

  useEffect(() => {
    return () => {
      onBusyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    if (!downscaling) {
      setCancellingDownscale(false);
    }
  }, [downscaling]);

  useEffect(() => {
    const offScan = electronBridge.onScanProgress((p: ScanProgress) => {
      setProgress(p);
    });
    const offDsProgress = electronBridge.onDownscaleProgress((p: DownscaleProgress) => {
      setDsProgress(p);
    });
    const offDsComplete = electronBridge.onDownscaleComplete((r: DownscaleComplete) => {
      setDsResults(r);
      setDownscaling(false);
      setCancellingDownscale(false);
      setDsProgress(null);
      setConfirmingDownscale(false);
      // Track resized items separately from user-excluded files so "Restore" never resurrects them.
      setDownscaledPaths((prev) => {
        const next = new Set(prev);
        for (const f of r.files) {
          if (f.success && !f.originalKept) {
            next.add(f.path);
          }
        }
        return next;
      });
    });

    return () => {
      offScan();
      offDsProgress();
      offDsComplete();
      if (scanningRef.current) {
        void electronBridge.cancelScan();
      }
      if (downscalingRef.current) {
        void electronBridge.cancelCompression();
      }
      if (runtimeMode === 'preview') {
        electronBridge.disposePreviewTasks();
      }
    };
  }, [runtimeMode]);

  // Auto-dismiss open downscale confirmation whenever selection criteria or results change
  useEffect(() => {
    setConfirmingDownscale(false);
  }, [target, folder, scan, excluded, downscaledPaths]);

  const runScan = useCallback(
    async (dir?: string) => {
      const targetDir = dir || folder;
      if (!targetDir || isRuntimeBlocked) return;
      setScanning(true);
      setScan(null);
      setDsResults(null);
      setDownscaledPaths(new Set());
      setProgress(null);
      setError(null);
      setExcluded(new Set());
      setConfirmingDownscale(false);
      try {
        const result = await electronBridge.scanFolder(targetDir);
        setScan(result);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Scan failed';
        setError(msg || 'Scan failed');
      } finally {
        setScanning(false);
        setProgress(null);
      }
    },
    [folder, isRuntimeBlocked]
  );

  const handlePickFolder = useCallback(async () => {
    if (isRuntimeBlocked || scanning || downscaling) return;
    try {
      const picked = await electronBridge.selectFolder();
      if (!picked) return;
      setFolder(picked);
      setDsResults(null);
      setDownscaledPaths(new Set());
      setExcluded(new Set());
      setError(null);
      setConfirmingDownscale(false);
      await runScan(picked);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to open folder picker';
      setError(msg || 'Failed to open folder picker');
    }
  }, [isRuntimeBlocked, scanning, downscaling, runScan]);

  const handleLoadSampleScan = useCallback(async () => {
    if (!isPreview || isRuntimeBlocked || scanning || downscaling) return;
    setError(null);
    setDsResults(null);
    setDownscaledPaths(new Set());
    setExcluded(new Set());
    setConfirmingDownscale(false);
    try {
      const { folder: sampleFolder, summary } = await electronBridge.loadSampleScan();
      setFolder(sampleFolder);
      setScan(summary);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load sample scan';
      setError(msg || 'Failed to load sample scan');
    }
  }, [isPreview, isRuntimeBlocked, scanning, downscaling]);

  const handleCancelScan = useCallback(async () => {
    try {
      await electronBridge.cancelScan();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to stop scan';
      setError(msg || 'Failed to stop scan');
    }
  }, []);

  const removeFile = useCallback((filePath: string) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      next.add(filePath);
      return next;
    });
  }, []);

  const restoreRemoved = useCallback(() => {
    setExcluded(new Set());
  }, []);

  const handleSort = useCallback((key: SortKey) => {
    setSortKey((prevKey) => {
      if (prevKey === key) {
        setSortDir((prevDir) => (prevDir === 'desc' ? 'asc' : 'desc'));
        return prevKey;
      }
      setSortDir('desc');
      return key;
    });
  }, []);

  const above = useMemo(() => {
    if (!scan) return [];
    return scan.files
      .map((file) => ({ file, est: estimateDownscale(file, target) }))
      .filter((x) => x.est.above);
  }, [scan, target]);

  const remainingAbove = useMemo(
    () => above.filter((x) => !downscaledPaths.has(x.file.path)),
    [above, downscaledPaths]
  );

  const visible = useMemo(() => {
    const metric = (x: (typeof above)[number]) =>
      sortKey === 'saving'
        ? x.est.savingBytes
        : sortKey === 'size'
          ? x.file.size
          : x.file.width * x.file.height;

    return above
      .filter((x) => !excluded.has(x.file.path) && !downscaledPaths.has(x.file.path))
      .sort((a, b) => {
        const diff = metric(a) - metric(b);
        if (diff !== 0) return sortDir === 'asc' ? diff : -diff;
        return a.file.name.localeCompare(b.file.name);
      });
  }, [above, excluded, downscaledPaths, sortKey, sortDir]);

  const totalSize = useMemo(
    () => visible.reduce((sum, x) => sum + x.file.size, 0),
    [visible]
  );
  const totalProjected = useMemo(
    () => visible.reduce((sum, x) => sum + x.est.projectedSize, 0),
    [visible]
  );
  const totalSaving = useMemo(
    () => visible.reduce((sum, x) => sum + x.est.savingBytes, 0),
    [visible]
  );
  const savingPercent = totalSize > 0 ? clampPercent((totalSaving / totalSize) * 100) : 0;
  const removedCount = useMemo(
    () =>
      above.filter((x) => excluded.has(x.file.path) && !downscaledPaths.has(x.file.path)).length,
    [above, excluded, downscaledPaths]
  );

  const startDownscale = useCallback(async () => {
    if (isRuntimeBlocked || visible.length === 0) return;
    setConfirmingDownscale(false);
    setDownscaling(true);
    setCancellingDownscale(false);
    setDsResults(null);
    setDsProgress(null);
    setError(null);
    try {
      await electronBridge.startDownscale(
        visible.map((v) => ({ path: v.file.path, info: v.file })),
        target
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Downscale failed';
      setError(msg || 'Downscale failed');
    } finally {
      setDownscaling(false);
      setCancellingDownscale(false);
      setDsProgress(null);
    }
  }, [isRuntimeBlocked, visible, target]);

  const cancelDownscale = useCallback(async () => {
    if (cancellingDownscale) return;
    setCancellingDownscale(true);
    try {
      await electronBridge.cancelCompression();
    } catch (e: unknown) {
      setCancellingDownscale(false);
      const msg = e instanceof Error ? e.message : 'Failed to cancel downscale';
      setError(msg || 'Failed to cancel downscale');
    }
  }, [cancellingDownscale]);

  const scanPercent =
    progress && progress.total > 0
      ? clampPercent((progress.scanned / progress.total) * 100)
      : 0;

  const dsPercent = clampPercent(
    dsProgress && dsProgress.totalCount > 0
      ? ((dsProgress.currentIndex + clampPercent(dsProgress.compression?.percent ?? 0) / 100) /
          dsProgress.totalCount) *
          100
      : 0
  );

  const dsResized = dsResults ? dsResults.files.filter((f) => f.success && !f.originalKept) : [];
  const dsSaved = dsResized.reduce(
    (sum, f) => sum + Math.max(0, (f.inputSize || 0) - (f.outputSize || 0)),
    0
  );
  const dsFailed = dsResults ? dsResults.files.filter((f) => !f.success) : [];
  const dsKeptCount = dsResults ? dsResults.files.filter((f) => f.originalKept).length : 0;

  const hasResultsCta = Boolean(scan && !scanning && visible.length > 0);

  return (
    <div className="flex flex-col gap-3.5">
      <Card>
        <CardHeader>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <h2 className="text-[13px] font-medium text-surface-100">
              Folder scan
            </h2>
            <span className="text-xs text-surface-400">
              Finds videos above a resolution threshold, including subfolders
            </span>
          </div>
          {folder && !scanning && scan && (
            <span className="font-mono text-xs text-surface-400 tabular-nums">
              {scan.videoCount} {scan.videoCount === 1 ? 'video' : 'videos'}
              {scan.unreadable > 0 && ` · ${scan.unreadable} unreadable`}
              {scan.cancelled && ' · stopped early'}
            </span>
          )}
        </CardHeader>

        <CardBody className="space-y-4">
          <div>
            <label
              htmlFor={folderInputId}
              className="block text-xs font-medium text-surface-200 mb-1.5"
            >
              Source folder
            </label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                id={folderInputId}
                type="text"
                readOnly
                value={folder ?? ''}
                placeholder="No folder selected"
                aria-describedby={folderHintId}
                title={folder || 'No folder selected'}
                className={`flex-1 min-w-0 bg-surface-800 border border-white/[0.08] rounded-[7px] px-3 py-1.5 min-h-[34px] font-mono text-xs text-surface-100 placeholder:font-sans placeholder:text-surface-400 truncate ${FOCUS_RING_CLASS}`}
              />
              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
                <Button
                  variant={!folder && !hasResultsCta ? 'primary' : 'secondary'}
                  size="md"
                  onClick={handlePickFolder}
                  disabled={isRuntimeBlocked || scanning || downscaling}
                  className="flex-1 sm:flex-initial"
                >
                  Choose folder
                </Button>
                {folder && !scanning && (
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => runScan()}
                    disabled={isRuntimeBlocked || downscaling}
                    className="flex-1 sm:flex-initial"
                  >
                    Rescan
                  </Button>
                )}
                {isPreview && (
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={handleLoadSampleScan}
                    disabled={isRuntimeBlocked || scanning || downscaling}
                    className="flex-1 sm:flex-initial"
                  >
                    Load sample
                  </Button>
                )}
              </div>
            </div>
            <span id={folderHintId} className="sr-only">
              Subfolders are scanned recursively.
            </span>
          </div>

          <fieldset disabled={isRuntimeBlocked || downscaling} className="min-w-0 border-0 p-0 m-0">
            <div className="flex items-baseline justify-between gap-2 flex-wrap mb-1.5">
              <legend className="text-xs font-medium text-surface-200">
                Maximum resolution
              </legend>
              <span className="font-mono text-[11px] text-surface-400 tabular-nums">
                Short side &gt; {TARGET_HEIGHTS[target]}px
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {RESOLUTION_TARGETS.map((t) => {
                const isSelected = target === t;
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setTarget(t)}
                    className={`relative min-h-[44px] px-2.5 py-1.5 rounded-[7px] text-left border touch-manipulation select-none transition-[background-color,border-color,color,transform] duration-150 enabled:active:scale-[0.985] disabled:opacity-45 disabled:cursor-not-allowed ${FOCUS_RING_CLASS} ${
                      isSelected
                        ? 'bg-surface-700/90 border-white/[0.24] text-surface-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-surface-800 border-white/[0.07] text-surface-200 hover:border-white/[0.15] hover:bg-surface-800/80'
                    }`}
                  >
                    {isSelected && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-primary-500"
                      />
                    )}
                    <span className="block font-mono text-xs font-medium tabular-nums">
                      {t}
                    </span>
                    <span
                      className={`block text-[11px] leading-tight mt-0.5 ${
                        isSelected ? 'text-surface-200' : 'text-surface-400'
                      }`}
                    >
                      {THRESHOLD_INFO[t]}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {scanning && (
            <div className="space-y-2 pt-2 border-t border-white/[0.07]" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-xs text-surface-200 tabular-nums">
                <span>
                  {progress ? `Scanning ${progress.scanned} of ${progress.total}` : 'Scanning…'}
                </span>
                {progress && progress.videoCount > 0 && (
                  <span className="font-mono text-surface-400">
                    {progress.videoCount} {progress.videoCount === 1 ? 'video' : 'videos'}
                  </span>
                )}
              </div>
              <ProgressBar
                value={scanPercent}
                indeterminate={!progress || progress.total <= 0}
                label="Folder scan progress"
              />
              <div className="flex items-center justify-between gap-3">
                <p className="font-mono text-[11px] text-surface-400 truncate min-w-0">
                  {progress?.currentFile || 'Preparing folder scan…'}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleCancelScan}
                  className="shrink-0"
                >
                  Stop
                </Button>
              </div>
            </div>
          )}

          {error && (
            <StatusBanner
              tone="danger"
              role="alert"
              compact
              onDismiss={() => setError(null)}
            >
              {error}
            </StatusBanner>
          )}
        </CardBody>
      </Card>

      {dsResults && (
        <StatusBanner
          tone={dsFailed.length > 0 ? 'warning' : 'success'}
          role="status"
          title={`${dsResized.length} of ${dsResults.files.length} ${dsResults.files.length === 1 ? 'video' : 'videos'} resized to ${dsResults.target}${dsResults.cancelled ? ' · cancelled' : ''}`}
          onDismiss={() => setDsResults(null)}
        >
          <p className="font-mono text-xs tabular-nums">
            Saved {formatSize(dsSaved)}
            {dsKeptCount > 0 &&
              ` · ${dsKeptCount} kept original (encoded output was larger)`}
          </p>
          {isPreview && (
            <p className="text-[11px] text-surface-400 mt-1">
              Simulated preview — no files modified on disk.
            </p>
          )}
          {dsFailed.length > 0 && (
            <ul className="mt-2 space-y-1 max-h-24 overflow-y-auto dark-scrollbar">
              {dsFailed.map((f) => (
                <li key={f.path} className="font-mono text-[11px] text-[#f89696] break-words">
                  {getBasename(f.path)}: {f.error || 'Failed'}
                </li>
              ))}
            </ul>
          )}
        </StatusBanner>
      )}

      {scan && !scanning && (
        <Card>
          <CardHeader>
            <div className="flex items-baseline gap-2 flex-wrap">
              <h3 className="text-[13px] font-medium text-surface-100 tabular-nums">
                Above {target}
              </h3>
              <span className="font-mono text-xs text-surface-400 tabular-nums">
                {visible.length} of {scan.videoCount}
              </span>
            </div>

            {remainingAbove.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                {removedCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={restoreRemoved}
                    disabled={isRuntimeBlocked || downscaling}
                    className="tabular-nums"
                  >
                    Restore {removedCount}
                  </Button>
                )}

                <span id={sortGroupLabelId} className="sr-only">
                  Sort matching videos
                </span>
                <div
                  role="group"
                  aria-labelledby={sortGroupLabelId}
                  className="inline-flex items-center bg-surface-950/90 border border-white/[0.08] rounded-lg p-[2px] gap-0.5"
                >
                  {SORT_KEYS.map((key) => {
                    const isActive = sortKey === key;
                    const directionLabel = sortDir === 'desc' ? 'descending' : 'ascending';
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={isActive}
                        aria-label={
                          isActive
                            ? `Sort by ${SORT_LABELS[key]}, ${directionLabel}`
                            : `Sort by ${SORT_LABELS[key]}`
                        }
                        onClick={() => handleSort(key)}
                        className={`min-h-[26px] px-2.5 py-0.5 rounded-[5px] text-xs font-medium inline-flex items-center gap-1 touch-manipulation select-none transition-[background-color,color] duration-150 ${FOCUS_RING_CLASS} ${
                          isActive
                            ? 'bg-surface-700 text-surface-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                            : 'text-surface-400 hover:text-surface-100 hover:bg-white/[0.04]'
                        }`}
                      >
                        <span>{SORT_LABELS[key]}</span>
                        {isActive && (
                          <span aria-hidden="true" className="text-primary-400">
                            {sortDir === 'desc' ? '↓' : '↑'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </CardHeader>

          {visible.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] border-b border-white/[0.07] bg-surface-850/40">
              <div className="px-4 py-2.5">
                <p className="text-xs text-surface-400">Current size</p>
                <p className="font-mono text-sm font-medium text-surface-100 mt-0.5 tabular-nums">
                  {formatSize(totalSize)}
                </p>
              </div>
              <div className="px-4 py-2.5">
                <p className="text-xs text-surface-400">Estimated after</p>
                <p className="font-mono text-sm font-medium text-surface-100 mt-0.5 tabular-nums">
                  {formatSize(totalProjected)}
                </p>
              </div>
              <div className="px-4 py-2.5">
                <p className="text-xs text-surface-400">Estimated saving</p>
                <p className="font-mono text-sm font-medium mt-0.5 text-[#7ad9a8] tabular-nums">
                  -{formatSize(totalSaving)}{' '}
                  <span className="text-xs text-[#7ad9a8]/80">
                    ({savingPercent.toFixed(0)}%)
                  </span>
                </p>
              </div>
            </div>
          )}

          {visible.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-surface-400">
              {scan.videoCount === 0
                ? 'No video files found in this folder.'
                : above.length === 0
                  ? `No videos exceed ${target} in this folder.`
                  : remainingAbove.length === 0
                    ? `All matching videos above ${target} have been downscaled. Rescan to refresh.`
                    : `All ${remainingAbove.length} matching ${remainingAbove.length === 1 ? 'video was' : 'videos were'} excluded from the list.`}
            </p>
          ) : (
            <>
              {/* Desktop aligned multi-column table */}
              <div className="hidden md:block">
                <div className="grid grid-cols-[minmax(0,1fr)_96px_88px_88px_96px_36px] gap-3 px-4 py-2 text-xs font-medium text-surface-400 border-b border-white/[0.06] bg-surface-850/30">
                  <span>File</span>
                  <span className="text-right">Resolution</span>
                  <span className="text-right">Size</span>
                  <span className="text-right">After</span>
                  <span className="text-right">Saving</span>
                  <span className="sr-only">Actions</span>
                </div>
                <div className="divide-y divide-white/[0.06] max-h-80 overflow-y-auto dark-scrollbar">
                  {visible.map(({ file, est }) => (
                    <div
                      key={file.path}
                      className="grid grid-cols-[minmax(0,1fr)_96px_88px_88px_96px_36px] gap-3 px-4 py-2.5 items-center hover:bg-white/[0.02] transition-colors duration-150"
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-surface-100 truncate" title={file.path}>
                          {file.name}
                        </p>
                        <p className="font-mono text-[11px] text-surface-400 truncate tabular-nums mt-0.5">
                          {file.relativePath} · {formatDuration(file.duration)}
                          {file.codec && ` · ${file.codec.toUpperCase()}`}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-surface-200 text-right tabular-nums">
                        {file.width}×{file.height}
                      </span>
                      <span className="font-mono text-xs text-surface-200 text-right tabular-nums">
                        {formatSize(file.size)}
                      </span>
                      <span className="font-mono text-xs text-surface-300 text-right tabular-nums">
                        {formatSize(est.projectedSize)}
                      </span>
                      <span className="font-mono text-xs font-medium text-right tabular-nums text-[#7ad9a8]">
                        -{formatSize(est.savingBytes)}
                      </span>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => removeFile(file.path)}
                          disabled={isRuntimeBlocked || downscaling}
                          title="Exclude from downscale"
                          aria-label={`Remove ${file.name}`}
                          className={`min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-md text-surface-400 hover:text-[#fca5a5] hover:bg-[#ef6b6b]/[0.12] touch-manipulation transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS_RING_CLASS}`}
                        >
                          <RemoveIcon />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Narrow viewport stacked cards */}
              <div className="md:hidden divide-y divide-white/[0.06] max-h-96 overflow-y-auto dark-scrollbar">
                {visible.map(({ file, est }) => (
                  <div key={file.path} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium text-surface-100 truncate" title={file.path}>
                          {file.name}
                        </p>
                        <p className="font-mono text-[11px] text-surface-400 truncate tabular-nums mt-0.5">
                          {file.relativePath} · {formatDuration(file.duration)}
                          {file.codec && ` · ${file.codec.toUpperCase()}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFile(file.path)}
                        disabled={isRuntimeBlocked || downscaling}
                        title="Exclude from downscale"
                        aria-label={`Remove ${file.name}`}
                        className={`min-w-[30px] min-h-[30px] shrink-0 inline-flex items-center justify-center rounded-md text-surface-400 hover:text-[#fca5a5] hover:bg-[#ef6b6b]/[0.12] touch-manipulation transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS_RING_CLASS}`}
                      >
                        <RemoveIcon />
                      </button>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs tabular-nums">
                      <div>
                        <dt className="text-surface-400">Resolution</dt>
                        <dd className="font-mono text-surface-100 font-medium mt-0.5">
                          {file.width}×{file.height}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-surface-400">Size</dt>
                        <dd className="font-mono text-surface-100 font-medium mt-0.5">
                          {formatSize(file.size)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-surface-400">After</dt>
                        <dd className="font-mono text-surface-200 font-medium mt-0.5">
                          {formatSize(est.projectedSize)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-surface-400">Saving</dt>
                        <dd className="font-mono text-[#7ad9a8] font-medium mt-0.5">
                          -{formatSize(est.savingBytes)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ))}
              </div>
            </>
          )}

          {downscaling && (
            <div className="px-4 py-3 border-t border-white/[0.07] space-y-2" aria-live="polite">
              <div className="flex items-center justify-between gap-3 text-xs text-surface-200 tabular-nums">
                <span className="truncate min-w-0">
                  {dsProgress
                    ? `${dsProgress.currentIndex + 1}/${dsProgress.totalCount} · ${getBasename(dsProgress.currentFilePath)}`
                    : 'Starting…'}
                </span>
                <span className="font-mono shrink-0 font-medium">
                  {clampPercent(dsPercent).toFixed(0)}%
                </span>
              </div>
              <ProgressBar
                value={clampPercent(dsPercent)}
                indeterminate={!dsProgress}
                label="Downscale progress"
              />
            </div>
          )}

          {confirmingDownscale && !downscaling && visible.length > 0 && (
            <div className="px-4 py-3 border-t border-white/[0.07] bg-surface-950/50">
              <StatusBanner
                tone="warning"
                role="status"
                title={`Downscale ${visible.length} ${visible.length === 1 ? 'video' : 'videos'} to ${target}?`}
                action={
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setConfirmingDownscale(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={startDownscale}
                    >
                      Confirm downscale
                    </Button>
                  </div>
                }
              >
                Replaces larger originals in-place. Originals are deleted only when the resized file is smaller.
              </StatusBanner>
            </div>
          )}

          <CardFooter className="justify-between">
            <p className="text-[11px] text-surface-400 max-w-md leading-snug">
              Re-encodes at {target} in the source codec and copies audio. Originals are replaced only when the output is smaller.
            </p>
            {downscaling ? (
              <Button
                variant="secondary"
                size="md"
                disabled={cancellingDownscale}
                loading={cancellingDownscale}
                onClick={cancelDownscale}
                className="w-full sm:w-auto shrink-0"
              >
                {cancellingDownscale ? 'Cancelling…' : 'Cancel'}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="md"
                onClick={() => setConfirmingDownscale(true)}
                disabled={isRuntimeBlocked || visible.length === 0 || confirmingDownscale}
                className="w-full sm:w-auto shrink-0 tabular-nums"
              >
                Downscale {visible.length} {visible.length === 1 ? 'video' : 'videos'} to {target}
              </Button>
            )}
          </CardFooter>
        </Card>
      )}
    </div>
  );
}

export default ScanPanel;
