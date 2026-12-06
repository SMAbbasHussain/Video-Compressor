import React from 'react';
import { CompressionSettings } from '../types';
import { getBasename } from '../utils';
import QualitySlider from './QualitySlider';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  FOCUS_RING_CLASS,
  SegmentedControl,
  ToggleSwitch,
} from './ui/Primitives';

interface SettingsPanelProps {
  settings: CompressionSettings;
  onChange: <K extends keyof CompressionSettings>(
    key: K,
    value: CompressionSettings[K]
  ) => void;
  cpuCount: number;
  disabled?: boolean;
  includeQuality?: boolean;
  outputPath?: string | null;
  onSelectOutput?: () => void;
}

const CODEC_OPTIONS: ReadonlyArray<{
  value: CompressionSettings['codec'];
  label: string;
  hint: string;
}> = [
  { value: 'auto', label: 'Auto', hint: 'Per-file analysis' },
  { value: 'h265', label: 'H.265 / HEVC', hint: '~50% smaller' },
  { value: 'av1', label: 'AV1', hint: 'Smallest file' },
  { value: 'h264', label: 'H.264', hint: 'Broadest playback' },
];

const PRESET_OPTIONS: ReadonlyArray<{
  value: CompressionSettings['preset'];
  label: string;
}> = [
  { value: 'slow', label: 'Slow' },
  { value: 'medium', label: 'Medium' },
  { value: 'fast', label: 'Fast' },
];

const RESOLUTION_OPTIONS: ReadonlyArray<{
  value: CompressionSettings['resolution'];
  label: string;
  mono?: boolean;
}> = [
  { value: 'original', label: 'Original' },
  { value: '2160p', label: '4K', mono: true },
  { value: '1440p', label: '1440p', mono: true },
  { value: '1080p', label: '1080p', mono: true },
  { value: '720p', label: '720p', mono: true },
  { value: '480p', label: '480p', mono: true },
];

const AUDIO_OPTIONS: ReadonlyArray<{
  value: CompressionSettings['audioMode'];
  label: string;
}> = [
  { value: 'optimize', label: '96k AAC' },
  { value: 'copy', label: 'Copy' },
  { value: 'remove', label: 'Remove' },
];

export default function SettingsPanel({
  settings,
  onChange,
  cpuCount,
  disabled = false,
  includeQuality = false,
  outputPath,
  onSelectOutput,
}: SettingsPanelProps) {
  const maxThreads = Math.max(2, cpuCount);
  const clampedThreads = Math.min(maxThreads, Math.max(2, settings.parallelJobs));
  const threadsPct =
    maxThreads > 2 ? ((clampedThreads - 2) / (maxThreads - 2)) * 100 : 100;

  return (
    <Card>
      <CardHeader>
        <h2 className="text-[13px] font-medium text-surface-100">
          Encoding
        </h2>
        <span className="font-mono text-[11px] text-surface-400">
          {settings.codec === 'av1' ? 'MKV' : settings.codec === 'auto' ? 'Auto' : 'MP4'}
        </span>
      </CardHeader>

      <CardBody className="p-3.5 space-y-3">
        <fieldset className="border-0 p-0 m-0" disabled={disabled}>
          <legend className="text-xs font-medium text-surface-200 mb-1.5">
            Video codec
          </legend>
          <div className="grid grid-cols-2 gap-1.5">
            {CODEC_OPTIONS.map(({ value, label, hint }) => {
              const selected = settings.codec === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => onChange('codec', value)}
                  className={[
                    'relative min-h-[42px] px-2.5 py-1.5 rounded-[7px] border text-left',
                    'transition-[background-color,border-color,color,transform] duration-150',
                    'enabled:active:scale-[0.985] touch-manipulation',
                    'disabled:opacity-45 disabled:cursor-not-allowed',
                    FOCUS_RING_CLASS,
                    selected
                      ? 'bg-surface-700/90 border-white/[0.24] text-surface-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'bg-surface-800 border-white/[0.07] text-surface-200 hover:border-white/[0.15] hover:bg-surface-800/80',
                  ].join(' ')}
                >
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-primary-500"
                    />
                  )}
                  <span className="block text-xs font-medium leading-tight pr-3">
                    {label}
                  </span>
                  <span
                    className={[
                      'block mt-0.5 text-[11px] leading-tight',
                      selected ? 'text-surface-200' : 'text-surface-400',
                    ].join(' ')}
                  >
                    {hint}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {includeQuality && (
          <div className="pt-3 border-t border-white/[0.07]">
            <QualitySlider
              embedded
              value={settings.quality}
              onChange={(v) => onChange('quality', v)}
              disabled={disabled}
            />
          </div>
        )}

        <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
          <div>
            <p className="text-xs font-medium text-surface-200 mb-1">
              Speed preset
            </p>
            <SegmentedControl
              ariaLabel="Encoder speed preset"
              size="sm"
              fullWidth
              disabled={disabled}
              value={settings.preset}
              onChange={(preset) => onChange('preset', preset)}
              options={PRESET_OPTIONS}
            />
          </div>

          <fieldset className="border-0 p-0 m-0" disabled={disabled}>
            <legend className="text-xs font-medium text-surface-200 mb-1">
              Resolution
            </legend>
            <div className="grid grid-cols-3 gap-1.5">
              {RESOLUTION_OPTIONS.map(({ value, label, mono }) => {
                const selected = settings.resolution === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    disabled={disabled}
                    onClick={() => onChange('resolution', value)}
                    className={[
                      'min-h-[30px] px-2 py-1 rounded-md text-xs font-medium border tabular-nums',
                      'transition-[background-color,border-color,color,transform] duration-150',
                      'enabled:active:scale-[0.985] touch-manipulation',
                      'disabled:opacity-45 disabled:cursor-not-allowed',
                      mono ? 'font-mono' : '',
                      FOCUS_RING_CLASS,
                      selected
                        ? 'bg-surface-700/90 border-white/[0.24] text-surface-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-surface-800 border-white/[0.07] text-surface-300 hover:border-white/[0.15] hover:text-surface-100',
                    ].join(' ')}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div>
            <p className="text-xs font-medium text-surface-200 mb-1">
              Audio track
            </p>
            <SegmentedControl
              ariaLabel="Audio handling"
              size="sm"
              fullWidth
              disabled={disabled}
              value={settings.audioMode}
              onChange={(audioMode) => onChange('audioMode', audioMode)}
              options={AUDIO_OPTIONS}
            />
          </div>
        </div>

        <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
          <div className="space-y-2">
            <ToggleSwitch
              id="parallel-compression-toggle"
              checked={settings.parallel}
              disabled={disabled}
              onChange={(checked) => onChange('parallel', checked)}
              label="Parallel segments"
              description={
                settings.parallel
                  ? `Split CPU encodes across ${clampedThreads} workers`
                  : 'Single-threaded encode'
              }
            />

            {settings.parallel && (
              <div className="pt-0.5">
                {maxThreads > 2 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="parallel-jobs-slider"
                        className="text-xs text-surface-300"
                      >
                        Worker threads
                      </label>
                      <span className="font-mono text-xs text-surface-100 tabular-nums">
                        {clampedThreads}/{maxThreads}
                      </span>
                    </div>
                    <input
                      id="parallel-jobs-slider"
                      type="range"
                      min={2}
                      max={maxThreads}
                      step={1}
                      value={clampedThreads}
                      disabled={disabled}
                      style={{ '--range-pct': `${threadsPct}%` } as React.CSSProperties}
                      aria-valuetext={`${clampedThreads} threads out of ${maxThreads} available CPU cores`}
                      onChange={(e) =>
                        onChange('parallelJobs', parseInt(e.target.value, 10))
                      }
                    />
                  </div>
                ) : (
                  <p className="font-mono text-[11px] text-surface-400 tabular-nums">
                    2 threads (max available)
                  </p>
                )}
              </div>
            )}
          </div>

          <ToggleSwitch
            id="hw-accel-toggle"
            checked={settings.hwAccel}
            disabled={disabled}
            onChange={(checked) => onChange('hwAccel', checked)}
            label="Hardware acceleration"
            description={
              settings.hwAccel
                ? 'Use GPU when supported (CPU fallback for AV1)'
                : 'Software CPU encoding'
            }
          />
        </div>

        {outputPath && (
          <div className="pt-3.5 border-t border-white/[0.07]">
            <p className="text-xs font-medium text-surface-200 mb-1.5">
              Output file
            </p>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0 bg-surface-800 border border-white/[0.08] rounded-md px-2.5 py-1.5 font-mono text-xs text-surface-200 truncate">
                {getBasename(outputPath)}
              </div>
              {onSelectOutput && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  onClick={onSelectOutput}
                >
                  Choose
                </Button>
              )}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
