import React from 'react';
import { clampPercent } from '../utils';
import { Card, CardBody } from './ui/Primitives';

interface QualitySliderProps {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  embedded?: boolean;
}

const QUALITY_TIERS = [
  { range: [90, 100], label: 'Master', desc: 'Near-lossless archival output' },
  { range: [70, 89], label: 'Best', desc: 'Visually transparent to source' },
  { range: [45, 69], label: 'Balanced', desc: 'Strong size reduction, clean detail' },
  { range: [20, 44], label: 'Compact', desc: 'Noticeable compression, smaller files' },
  { range: [0, 19], label: 'Smallest', desc: 'Maximum size reduction' },
] as const;

function getCurrentTier(value: number) {
  return (
    QUALITY_TIERS.find((tier) => value >= tier.range[0] && value <= tier.range[1]) ||
    QUALITY_TIERS[2]
  );
}

export default function QualitySlider({
  value,
  onChange,
  disabled = false,
  embedded = false,
}: QualitySliderProps) {
  const safeValue = Math.round(clampPercent(value));
  const current = getCurrentTier(safeValue);
  const sliderStyle = {
    '--range-pct': `${safeValue}%`,
  } as React.CSSProperties;

  const content = (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <label
          htmlFor="quality-slider"
          className="text-xs font-medium text-surface-200"
        >
          Quality
        </label>
        <div className="flex items-baseline gap-2 tabular-nums">
          <span className="text-xs text-surface-300">{current.label}</span>
          <span className="font-mono text-xs font-medium text-surface-50">
            {safeValue}
            <span className="text-surface-400">/100</span>
          </span>
        </div>
      </div>

      <input
        id="quality-slider"
        type="range"
        min={0}
        max={100}
        step={1}
        value={safeValue}
        disabled={disabled}
        style={sliderStyle}
        aria-valuetext={`${safeValue} out of 100 — ${current.label}: ${current.desc}`}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
      />

      <div className="flex items-center justify-between gap-2 text-[11px] text-surface-400">
        <span>{current.desc}</span>
        <span className="font-mono shrink-0 tabular-nums">0–100</span>
      </div>
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <Card>
      <CardBody>{content}</CardBody>
    </Card>
  );
}
