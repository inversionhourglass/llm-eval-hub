import { Calendar } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type TimeRangePreset = 'all' | '7d' | '14d' | '30d' | '90d' | 'custom';

export interface TimeRangeValue {
  preset: TimeRangePreset;
  dateFrom: string;
  dateTo: string;
}

export const DEFAULT_TIME_RANGE: TimeRangeValue = {
  preset: 'all',
  dateFrom: '',
  dateTo: '',
};

const PRESETS: ReadonlyArray<{ id: TimeRangePreset; days?: number }> = [
  { id: 'all' },
  { id: '7d', days: 7 },
  { id: '14d', days: 14 },
  { id: '30d', days: 30 },
  { id: '90d', days: 90 },
  { id: 'custom' },
];

function formatUtcDateDaysAgo(days: number): string {
  const target = new Date(Date.now() - days * 86_400_000);
  const year = target.getUTCFullYear();
  const month = String(target.getUTCMonth() + 1).padStart(2, '0');
  const day = String(target.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveTimeRangeQuery(value: TimeRangeValue): {
  dateFrom?: string;
  dateTo?: string;
} {
  if (value.preset === 'all') return {};
  if (value.preset === 'custom') {
    const out: { dateFrom?: string; dateTo?: string } = {};
    if (value.dateFrom) out.dateFrom = value.dateFrom;
    if (value.dateTo) out.dateTo = value.dateTo;
    return out;
  }
  const match = PRESETS.find((p) => p.id === value.preset);
  if (!match?.days) return {};
  return { dateFrom: formatUtcDateDaysAgo(match.days) };
}

export function TimeRangeBar({
  value,
  onChange,
}: {
  value: TimeRangeValue;
  onChange: (next: TimeRangeValue) => void;
}) {
  const { t } = useTranslation();

  const labelForPreset = (preset: TimeRangePreset): string => {
    if (preset === 'all') return t('time.all');
    if (preset === '7d') return t('time.last7d');
    if (preset === '14d') return t('time.last14d');
    if (preset === '30d') return t('time.last30d');
    if (preset === '90d') return t('time.last90d');
    return t('time.custom');
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="inline-flex items-center gap-1.5 text-slate-400">
        <Calendar className="h-3.5 w-3.5" />
        {t('time.label')}:
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {PRESETS.map((p) => {
          const active = value.preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                onChange({
                  preset: p.id,
                  dateFrom: p.id === 'custom' ? value.dateFrom : '',
                  dateTo: p.id === 'custom' ? value.dateTo : '',
                })
              }
              className={`chip-btn ${active ? 'chip-btn-active' : ''}`}
            >
              {labelForPreset(p.id)}
            </button>
          );
        })}
      </div>
      {value.preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="date"
            aria-label={t('time.from')}
            value={value.dateFrom}
            onChange={(e) => onChange({ ...value, dateFrom: e.target.value })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
          />
          <span className="text-slate-500">→</span>
          <input
            type="date"
            aria-label={t('time.to')}
            value={value.dateTo}
            onChange={(e) => onChange({ ...value, dateTo: e.target.value })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
          />
        </div>
      )}
    </div>
  );
}
