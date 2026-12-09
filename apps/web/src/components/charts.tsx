import { clamp } from '@/lib/format';

const PALETTE = {
  signal: '#D8FF4F',
  info: '#7DD3FC',
  critical: '#FF6A55',
  high: '#FFA94D',
  medium: '#F2D06B',
  ok: '#5BE49B',
  muted: '#8B8F96',
};

function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return path;
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = Math.pow(10, exponent);
  const normalized = value / base;
  const step = normalized <= 1.5 ? 1.5 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
  return step * base;
}

export function AreaChart({
  data,
  height = 220,
  color = 'signal',
  id = 'area',
  valueFormat,
  dateLabels = true,
}: {
  data: Array<{ date: string; value: number }>;
  height?: number;
  color?: keyof typeof PALETTE;
  id?: string;
  valueFormat?: (value: number) => string;
  dateLabels?: boolean;
}) {
  const width = 760;
  const pad = { top: 18, right: 10, bottom: dateLabels ? 26 : 8, left: 8 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.value), 1));
  const min = 0;

  const points = data.map((point, index) => ({
    x: pad.left + (index / Math.max(1, data.length - 1)) * innerW,
    y: pad.top + innerH - ((point.value - min) / (max - min)) * innerH,
    ...point,
  }));

  const line = smoothPath(points);
  const area = points.length
    ? `${line} L ${points[points.length - 1].x.toFixed(2)} ${(pad.top + innerH).toFixed(2)} L ${points[0].x.toFixed(2)} ${(pad.top + innerH).toFixed(2)} Z`
    : '';
  const stroke = PALETTE[color];

  const labelIndexes = data.length > 2 ? [0, Math.floor((data.length - 1) / 2), data.length - 1] : [0];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Trend chart">
      <defs>
        <linearGradient id={`grad-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>

      {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
        const y = pad.top + innerH * fraction;
        return (
          <line
            key={fraction}
            x1={pad.left}
            x2={width - pad.right}
            y1={y}
            y2={y}
            stroke="#23272B"
            strokeDasharray={fraction === 1 ? undefined : '3 5'}
            strokeWidth="1"
          />
        );
      })}

      <text x={pad.left} y={pad.top - 5} fill="#5F646B" fontSize="9" fontFamily="Geist Mono, monospace">
        {valueFormat ? valueFormat(max) : max.toLocaleString('en-US')}
      </text>

      {area && <path d={area} fill={`url(#grad-${id})`} />}
      {line && <path d={line} fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />}

      {points.map((point, index) => (
        <g key={point.date}>
          <circle cx={point.x} cy={point.y} r={index === points.length - 1 ? 3 : 1.6} fill={stroke} opacity={index === points.length - 1 ? 1 : 0.55}>
            <title>{`${point.date}: ${valueFormat ? valueFormat(point.value) : point.value}`}</title>
          </circle>
          {index === points.length - 1 && (
            <circle cx={point.x} cy={point.y} r="7" fill={stroke} opacity="0.12" />
          )}
        </g>
      ))}

      {dateLabels &&
        labelIndexes.map((index) => {
          const point = points[index];
          if (!point) return null;
          const anchor = index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle';
          return (
            <text
              key={`label-${index}`}
              x={point.x}
              y={height - 6}
              textAnchor={anchor}
              fill="#5F646B"
              fontSize="9"
              fontFamily="Geist Mono, monospace"
            >
              {point.date.slice(5)}
            </text>
          );
        })}
    </svg>
  );
}

export function DemandForecastChart({
  history,
  forecast,
  height = 210,
}: {
  history: Array<{ date: string; quantity: number }>;
  forecast: Array<{ date: string; units: number }>;
  height?: number;
}) {
  const width = 760;
  const pad = { top: 16, right: 10, bottom: 24, left: 8 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const all = [...history.map((p) => p.quantity), ...forecast.map((p) => p.units)];
  const max = niceMax(Math.max(...all, 1));
  const total = history.length + forecast.length;

  const toPoint = (value: number, index: number) => ({
    x: pad.left + (index / Math.max(1, total - 1)) * innerW,
    y: pad.top + innerH - (value / max) * innerH,
  });

  const historyPoints = history.map((point, index) => ({ ...toPoint(point.quantity, index), ...point }));
  const forecastPoints = forecast.map((point, index) => ({
    ...toPoint(point.units, history.length + index),
    ...point,
  }));

  const historyLine = smoothPath(historyPoints);
  const forecastLine = smoothPath(forecastPoints);
  const splitX = historyPoints[historyPoints.length - 1]?.x ?? pad.left;
  const area = historyPoints.length
    ? `${historyLine} L ${splitX} ${pad.top + innerH} L ${pad.left} ${pad.top + innerH} Z`
    : '';

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Demand history and forecast">
      <defs>
        <linearGradient id="demand-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={PALETTE.signal} stopOpacity="0.16" />
          <stop offset="100%" stopColor={PALETTE.signal} stopOpacity="0" />
        </linearGradient>
      </defs>

      {[0, 0.33, 0.66, 1].map((fraction) => (
        <line
          key={fraction}
          x1={pad.left}
          x2={width - pad.right}
          y1={pad.top + innerH * fraction}
          y2={pad.top + innerH * fraction}
          stroke="#23272B"
          strokeDasharray="3 5"
        />
      ))}

      <line x1={splitX} x2={splitX} y1={pad.top} y2={pad.top + innerH} stroke="#3A4147" strokeDasharray="2 4" />
      <text x={splitX + 4} y={pad.top + 8} fill="#8B8F96" fontSize="9" fontFamily="Geist Mono, monospace">
        TODAY
      </text>

      {area && <path d={area} fill="url(#demand-grad)" />}
      {historyLine && <path d={historyLine} fill="none" stroke={PALETTE.signal} strokeWidth="1.6" />}
      {forecastLine && (
        <path d={forecastLine} fill="none" stroke={PALETTE.info} strokeWidth="1.6" strokeDasharray="4 4" />
      )}

      {historyPoints.filter((_, index) => index % 7 === 0).map((point) => (
        <text
          key={point.date}
          x={point.x}
          y={height - 6}
          textAnchor="middle"
          fill="#5F646B"
          fontSize="9"
          fontFamily="Geist Mono, monospace"
        >
          {point.date.slice(5)}
        </text>
      ))}
      {forecastPoints.length > 0 && (
        <text
          x={width - pad.right}
          y={height - 6}
          textAnchor="end"
          fill={PALETTE.info}
          fontSize="9"
          fontFamily="Geist Mono, monospace"
        >
          {forecastPoints[forecastPoints.length - 1].date.slice(5)}
        </text>
      )}
    </svg>
  );
}

export function Sparkline({
  values,
  color = 'signal',
  width = 96,
  height = 26,
}: {
  values: number[];
  color?: keyof typeof PALETTE;
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return <div style={{ width, height }} />;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const points = values.map((value, index) => ({
    x: (index / (values.length - 1)) * width,
    y: height - ((value - min) / (max - min || 1)) * (height - 4) - 2,
  }));
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={smoothPath(points)} fill="none" stroke={PALETTE[color]} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function RiskSplit({
  critical,
  high,
  medium,
  low,
  showLabels = true,
}: {
  critical: number;
  high: number;
  medium: number;
  low: number;
  showLabels?: boolean;
}) {
  const total = Math.max(1, critical + high + medium + low);
  const segments = [
    { label: 'Critical', value: critical, color: 'bg-critical' },
    { label: 'High', value: high, color: 'bg-high' },
    { label: 'Medium', value: medium, color: 'bg-medium' },
    { label: 'Low', value: low, color: 'bg-white/15' },
  ];
  return (
    <div>
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full">
        {segments.map((segment) =>
          segment.value > 0 ? (
            <div
              key={segment.label}
              className={`${segment.color} h-full rounded-full`}
              style={{ width: `${(segment.value / total) * 100}%` }}
              title={`${segment.label}: ${segment.value}`}
            />
          ) : null,
        )}
      </div>
      {showLabels && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
          {segments.map((segment) => (
            <div key={segment.label} className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${segment.color}`} />
              <span className="text-[11px] text-muted">{segment.label}</span>
              <span className="num text-[11px] text-paper">{segment.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ScoreRing({ value, size = 64 }: { value: number; size?: number }) {
  const radius = (size - 8) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamp(value, 0, 100) / 100);
  const color = value >= 80 ? PALETTE.critical : value >= 55 ? PALETTE.high : value >= 30 ? PALETTE.medium : PALETTE.ok;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`Urgency score ${value}`}>
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#23272B" strokeWidth="4" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="52%"
        dominantBaseline="middle"
        textAnchor="middle"
        fill="#EDEAE3"
        fontSize={size / 4}
        fontFamily="Geist Mono, monospace"
      >
        {value}
      </text>
    </svg>
  );
}

export function MiniBars({ values, color = 'signal' }: { values: number[]; color?: keyof typeof PALETTE }) {
  const max = Math.max(...values, 1);
  return (
    <div className="flex h-6 items-end gap-[2px]">
      {values.map((value, index) => (
        <div
          key={index}
          className="w-[3px] rounded-sm"
          style={{ height: `${Math.max(8, (value / max) * 100)}%`, background: PALETTE[color], opacity: 0.35 + (index / values.length) * 0.65 }}
        />
      ))}
    </div>
  );
}
