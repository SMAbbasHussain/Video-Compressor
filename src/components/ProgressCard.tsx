import { useState } from 'react';
import { CompressionProgress } from '../types';
import { clampPercent } from '../utils';
import { Button, Card, CardBody, ProgressBar } from './ui/Primitives';

interface ProgressCardProps {
  progress: CompressionProgress | null;
  onCancel: () => void;
  cancelling?: boolean;
  batchInfo?: string;
  currentFileName?: string;
  totalEta?: string;
  overallPercent?: number;
}

export default function ProgressCard({
  progress,
  onCancel,
  cancelling,
  batchInfo,
  currentFileName,
  totalEta,
  overallPercent,
}: ProgressCardProps) {
  const [internalCancelling, setInternalCancelling] = useState(false);
  const isCancelling = cancelling ?? internalCancelling;

  const handleCancelClick = () => {
    if (isCancelling) return;
    if (cancelling === undefined) {
      setInternalCancelling(true);
    }
    onCancel();
  };

  const isPreparing = progress === null;
  const pct = progress ? clampPercent(progress.percent) : 0;
  const roundedPct = Math.round(pct);
  const clampedOverall =
    overallPercent !== undefined ? clampPercent(overallPercent) : undefined;
  const roundedOverall =
    clampedOverall !== undefined ? Math.round(clampedOverall) : undefined;

  return (
    <Card aria-live="polite">
      <CardBody className="space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-primary-500 shrink-0"
              />
              <span className="text-[13px] font-medium text-surface-50">
                {isPreparing
                  ? 'Preparing encoder…'
                  : batchInfo
                    ? `Encoding ${batchInfo}`
                    : 'Encoding…'}
              </span>
              {!isPreparing && progress.segmentInfo && (
                <span className="font-mono text-xs text-primary-300">
                  {progress.segmentInfo}
                </span>
              )}
            </div>
            {currentFileName && (
              <p
                className="text-xs text-surface-400 truncate mt-0.5 pl-4"
                title={currentFileName}
              >
                {currentFileName}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-base font-medium text-surface-50 tabular-nums">
              {isPreparing ? '…' : `${roundedPct}%`}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={isCancelling}
              loading={isCancelling}
              onClick={handleCancelClick}
            >
              {isCancelling ? 'Cancelling…' : 'Cancel'}
            </Button>
          </div>
        </div>

        <ProgressBar
          value={pct}
          indeterminate={isPreparing}
          label={
            isPreparing
              ? 'Preparing video encoder'
              : batchInfo
                ? `Current file progress (${batchInfo})`
                : 'Compression progress'
          }
        />

        {roundedOverall !== undefined && !isPreparing && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-surface-400">Overall batch</span>
              <span className="font-mono text-surface-200 tabular-nums">
                {roundedOverall}%
              </span>
            </div>
            <ProgressBar
              value={roundedOverall}
              size="sm"
              label="Overall batch progress"
            />
          </div>
        )}

        {!isPreparing && (
          <div
            className={[
              'grid gap-3 pt-3 border-t border-white/[0.07]',
              totalEta ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3',
            ].join(' ')}
          >
            <div>
              <p className="text-[11px] text-surface-400">Output</p>
              <p className="font-mono text-xs font-medium text-surface-100 tabular-nums mt-0.5">
                {progress.outputSize || '0 B'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-surface-400">Speed</p>
              <p className="font-mono text-xs font-medium text-surface-100 tabular-nums mt-0.5">
                {Number.isFinite(progress.fps) ? progress.fps.toFixed(0) : '0'} fps ·{' '}
                {progress.speed || '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-surface-400">
                {totalEta ? 'File ETA' : 'ETA'}
              </p>
              <p className="font-mono text-xs font-medium text-surface-100 tabular-nums mt-0.5">
                {progress.eta || '—'}
              </p>
            </div>
            {totalEta && (
              <div>
                <p className="text-[11px] text-surface-400">Batch ETA</p>
                <p className="font-mono text-xs font-medium text-surface-50 tabular-nums mt-0.5">
                  {totalEta}
                </p>
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
