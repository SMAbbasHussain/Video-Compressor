import React, { DragEvent, useCallback, useRef, useState } from 'react';
import { electronBridge, getRuntimeMode } from '../services/electronBridge';
import { isSupportedVideoFile, PRIMARY_VIDEO_EXTENSIONS } from '../utils';
import { FOCUS_RING_CLASS, StatusBanner } from './ui/Primitives';

export interface DropZoneProps {
  onFileSelect: (filePaths?: string[]) => void;
  onBrowserFilesSelect?: (files: File[]) => void;
  disabled?: boolean;
  variant?: 'full' | 'compact';
}

const ACCEPT_EXTENSIONS = PRIMARY_VIDEO_EXTENSIONS.join(',');
const FORMAT_SPEC = 'MP4 · MKV · MOV · AVI · WebM · FLV · WMV · M4V';

export default function DropZone({
  onFileSelect,
  onBrowserFilesSelect,
  disabled = false,
  variant = 'full',
}: DropZoneProps) {
  const [dragging, setDragging] = useState(false);
  const [dropWarning, setDropWarning] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const processFileList = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0 || disabled) return;
      const allFiles = Array.from(fileList);
      const runtimeMode = getRuntimeMode();

      if (runtimeMode === 'electron') {
        const resolvedPaths: string[] = [];
        for (const file of allFiles) {
          const resolvedPath = electronBridge.getPathForFile(file);
          if (resolvedPath) {
            resolvedPaths.push(resolvedPath);
          }
        }
        const validPaths = resolvedPaths.filter((p) => isSupportedVideoFile(p));
        const unsupportedCount = allFiles.length - validPaths.length;

        if (validPaths.length > 0) {
          if (unsupportedCount > 0) {
            setDropWarning(
              `Skipped ${unsupportedCount} unsupported file${unsupportedCount === 1 ? '' : 's'}. Supported: ${FORMAT_SPEC}.`
            );
          } else {
            setDropWarning(null);
          }
          onFileSelect(validPaths);
        } else {
          setDropWarning(
            `No supported video files found in that drop. Supported: ${FORMAT_SPEC}.`
          );
        }
        return;
      }

      if (runtimeMode === 'preview') {
        const validFiles = allFiles.filter((file) => isSupportedVideoFile(file.name));
        const unsupportedCount = allFiles.length - validFiles.length;

        if (validFiles.length > 0) {
          if (unsupportedCount > 0) {
            setDropWarning(
              `Skipped ${unsupportedCount} unsupported file${unsupportedCount === 1 ? '' : 's'}. Supported: ${FORMAT_SPEC}.`
            );
          } else {
            setDropWarning(null);
          }
          onBrowserFilesSelect?.(validFiles);
        } else {
          setDropWarning(
            `No supported video files found. Choose ${FORMAT_SPEC} files.`
          );
        }
      }
    },
    [disabled, onBrowserFilesSelect, onFileSelect]
  );

  const handleDragOver = useCallback(
    (e: DragEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (disabled) {
        e.dataTransfer.dropEffect = 'none';
        return;
      }
      e.dataTransfer.dropEffect = 'copy';
      if (!dragging) setDragging(true);
    },
    [disabled, dragging]
  );

  const handleDragLeave = useCallback((e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLButtonElement>) => {
      e.preventDefault();
      setDragging(false);
      if (disabled) return;
      processFileList(e.dataTransfer.files);
    },
    [disabled, processFileList]
  );

  const handleActivate = useCallback(() => {
    if (disabled) return;
    setDropWarning(null);
    const runtimeMode = getRuntimeMode();
    if (runtimeMode === 'preview') {
      inputRef.current?.click();
      return;
    }
    if (runtimeMode === 'electron') {
      onFileSelect();
    }
  }, [disabled, onFileSelect]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
      }
    },
    [disabled]
  );

  const handleFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (disabled) {
        e.target.value = '';
        return;
      }
      processFileList(e.target.files);
      e.target.value = '';
    },
    [disabled, processFileList]
  );

  const isCompact = variant === 'compact';

  return (
    <div className={isCompact ? 'flex flex-col gap-2' : 'flex-1 flex flex-col gap-3'}>
      <button
        type="button"
        disabled={disabled}
        aria-disabled={disabled || undefined}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={handleActivate}
        onKeyDown={handleKeyDown}
        className={[
          'group relative w-full text-center touch-manipulation select-none',
          'transition-[border-color,background-color,transform] duration-150',
          'disabled:opacity-45 disabled:cursor-not-allowed',
          FOCUS_RING_CLASS,
          isCompact
            ? 'rounded-lg border border-dashed px-4 py-3 flex flex-wrap items-center justify-center gap-2'
            : 'flex-1 min-h-[340px] rounded-[10px] border border-dashed px-6 py-12 flex flex-col items-center justify-center',
          disabled
            ? 'border-white/[0.06] bg-surface-900/50 pointer-events-none'
            : dragging
              ? 'border-solid border-primary-500 bg-primary-500/[0.06]'
              : 'border-white/[0.13] bg-surface-900 hover:border-white/[0.24] hover:bg-[#16161a]',
        ].join(' ')}
      >
        {!isCompact && (
          <>
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute top-3.5 left-3.5 h-3 w-3 border-t border-l transition-colors duration-150',
                dragging ? 'border-primary-500' : 'border-white/[0.2] group-hover:border-white/[0.35]',
              ].join(' ')}
            />
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute top-3.5 right-3.5 h-3 w-3 border-t border-r transition-colors duration-150',
                dragging ? 'border-primary-500' : 'border-white/[0.2] group-hover:border-white/[0.35]',
              ].join(' ')}
            />
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute bottom-3.5 left-3.5 h-3 w-3 border-b border-l transition-colors duration-150',
                dragging ? 'border-primary-500' : 'border-white/[0.2] group-hover:border-white/[0.35]',
              ].join(' ')}
            />
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute bottom-3.5 right-3.5 h-3 w-3 border-b border-r transition-colors duration-150',
                dragging ? 'border-primary-500' : 'border-white/[0.2] group-hover:border-white/[0.35]',
              ].join(' ')}
            />
          </>
        )}

        {isCompact ? (
          <>
            <svg
              aria-hidden="true"
              className={[
                'w-4 h-4 shrink-0 transition-colors duration-150',
                dragging ? 'text-primary-400' : 'text-surface-400 group-hover:text-surface-200',
              ].join(' ')}
              fill="none"
              viewBox="0 0 20 20"
              stroke="currentColor"
              strokeWidth={1.6}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 4.5v11M4.5 10h11" />
            </svg>
            <span className="text-xs font-medium text-surface-300 group-hover:text-surface-100">
              {dragging ? 'Release to add videos' : 'Drop more videos here or click to add'}
            </span>
          </>
        ) : (
          <div className="max-w-sm flex flex-col items-center">
            <div
              aria-hidden="true"
              className={[
                'h-11 w-11 rounded-lg border flex items-center justify-center mb-4 transition-colors duration-150',
                dragging
                  ? 'border-primary-500/40 bg-primary-500/[0.12] text-primary-400'
                  : 'border-white/[0.09] bg-surface-800 text-surface-200 group-hover:border-white/[0.18] group-hover:text-surface-50',
              ].join(' ')}
            >
              <svg
                className="w-5 h-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.6}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 16V5m0 0l-4 4m4-4l4 4M4 17v1.5A1.5 1.5 0 005.5 20h13a1.5 1.5 0 001.5-1.5V17"
                />
              </svg>
            </div>

            <span className="text-base font-semibold tracking-[-0.015em] text-surface-50">
              {dragging ? 'Release to add to queue' : 'Drop video files to compress'}
            </span>
            <span className="text-[13px] text-surface-300 mt-1.5 leading-relaxed">
              Click to browse disk. Originals are replaced only when the encoded file is smaller.
            </span>

            <span className="mt-5 font-mono text-[11px] text-surface-400 tracking-[0.02em]">
              <span className="sr-only">Supported formats: </span>
              {FORMAT_SPEC}
            </span>
          </div>
        )}
      </button>

      <input
        ref={inputRef}
        type="file"
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        multiple
        accept={`video/*,${ACCEPT_EXTENSIONS}`}
        onChange={handleFileInput}
      />

      {dropWarning && (
        <StatusBanner
          tone="warning"
          role="alert"
          compact
          onDismiss={() => setDropWarning(null)}
          dismissLabel="Dismiss unsupported file warning"
        >
          {dropWarning}
        </StatusBanner>
      )}
    </div>
  );
}
