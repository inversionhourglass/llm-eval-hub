import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Award, Clock, Download, Eye, EyeOff, Gauge, ShieldCheck, Zap } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../components/EChart.js';
import {
  DEFAULT_TIME_RANGE,
  TimeRangeBar,
  resolveTimeRangeQuery,
  type TimeRangeValue,
} from '../components/TimeRangeBar.js';
import {
  apiJson,
  type DomainSummaryItem,
  type EntityDrift,
  type ExperimentSummaryItem,
  type LeaderboardRow,
  type OverviewResponse,
  type TimeBucket,
} from '../lib/api.js';

const TREND_COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#60a5fa'];
const UNKNOWN_PARETO_PROVIDER = '__unknown__';

function getParetoPointProviders(pt: OverviewResponse['pareto'][number]): string[] {
  if (pt.provider) return [pt.provider];
  if (pt.providers.length > 0) return pt.providers;
  return [UNKNOWN_PARETO_PROVIDER];
}

function formatSigned(val: number | null | undefined, suffix = ''): string {
  if (val === null || val === undefined) return '—';
  return `${val > 0 ? '+' : ''}${val}${suffix}`;
}

function formatExperimentTime(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function OverviewRecommenderPage() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';

  const [domain, setDomain] = useState('backend');
  const [sliceMode, setSliceMode] = useState<'same-agent' | 'compare-harness' | 'compare-provider' | 'combined'>('same-agent');
  const [harness, setHarness] = useState('');
  const [canonicalModel, setCanonicalModel] = useState('');
  const [provider, setProvider] = useState('');
  const [mergeProviders, setMergeProviders] = useState(false);
  const [judgeModel, setJudgeModel] = useState('');
  const [purityMode, setPurityMode] = useState<'clean' | 'clean,partial-leak' | 'clean,partial-leak,tainted'>('clean,partial-leak');
  const [blindOnly, setBlindOnly] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [paretoX, setParetoX] = useState<'modelDurationSec' | 'wallClockSec' | 'costUsd' | 'reasoningTokens'>('modelDurationSec');
  const [hiddenParetoProviders, setHiddenParetoProviders] = useState<string[]>([]);
  const [timeRange, setTimeRange] = useState<TimeRangeValue>(DEFAULT_TIME_RANGE);
  const [trendMetric, setTrendMetric] = useState<'avgRelativeMargin' | 'avgScore' | 'winRate'>('avgRelativeMargin');
  const [trendBucket, setTrendBucket] = useState<TimeBucket>('auto');

  const resolvedDateRange = useMemo(() => resolveTimeRangeQuery(timeRange), [timeRange]);

  const domainSummaryQuery = useQuery({
    queryKey: ['domain-summary', mergeProviders, resolvedDateRange.dateFrom, resolvedDateRange.dateTo],
    queryFn: () => {
      const p = new URLSearchParams();
      if (mergeProviders) p.set('mergeProviders', 'true');
      if (resolvedDateRange.dateFrom) p.set('dateFrom', resolvedDateRange.dateFrom);
      if (resolvedDateRange.dateTo) p.set('dateTo', resolvedDateRange.dateTo);
      const qs = p.toString();
      return apiJson<DomainSummaryItem[]>(`/api/analytics/domain-summary${qs ? `?${qs}` : ''}`);
    },
  });

  const queryParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set('domain', domain);
    p.set('sliceMode', sliceMode);
    p.set('purity', purityMode);
    p.set('paretoX', paretoX);
    p.set('bucket', trendBucket);
    if (harness) p.set('harness', harness);
    if (canonicalModel) p.set('canonicalModel', canonicalModel);
    if (provider) p.set('provider', provider);
    if (mergeProviders) p.set('mergeProviders', 'true');
    if (judgeModel) p.set('judgeModel', judgeModel);
    if (blindOnly) p.set('judgingMode', 'blind');
    if (selectedTags.length > 0) p.set('tags', selectedTags.join(','));
    if (resolvedDateRange.dateFrom) p.set('dateFrom', resolvedDateRange.dateFrom);
    if (resolvedDateRange.dateTo) p.set('dateTo', resolvedDateRange.dateTo);
    return p.toString();
  }, [domain, sliceMode, purityMode, paretoX, trendBucket, harness, canonicalModel, provider, mergeProviders, judgeModel, blindOnly, selectedTags, resolvedDateRange]);

  const overviewQuery = useQuery({
    queryKey: ['overview', queryParams],
    queryFn: () => apiJson<OverviewResponse>(`/api/analytics/overview?${queryParams}`),
  });

  const expListQuery = useQuery({
    queryKey: ['experiments', domain, resolvedDateRange.dateFrom, resolvedDateRange.dateTo],
    queryFn: () => {
      const p = new URLSearchParams();
      p.set('domain', domain);
      if (resolvedDateRange.dateFrom) p.set('dateFrom', resolvedDateRange.dateFrom);
      if (resolvedDateRange.dateTo) p.set('dateTo', resolvedDateRange.dateTo);
      return apiJson<ExperimentSummaryItem[]>(`/api/experiments?${p.toString()}`);
    },
  });

  const overview = overviewQuery.data;

  const paretoProviderEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pt of overview?.pareto ?? []) {
      for (const prov of new Set(getParetoPointProviders(pt))) {
        counts.set(prov, (counts.get(prov) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => {
        if (a.key === UNKNOWN_PARETO_PROVIDER) return 1;
        if (b.key === UNKNOWN_PARETO_PROVIDER) return -1;
        return a.key.localeCompare(b.key);
      });
  }, [overview?.pareto]);

  const showParetoProviderFilter = paretoProviderEntries.some(
    (entry) => entry.key !== UNKNOWN_PARETO_PROVIDER,
  );

  const activeHiddenParetoSet = useMemo(() => {
    const present = new Set(paretoProviderEntries.map((entry) => entry.key));
    return new Set(hiddenParetoProviders.filter((key) => present.has(key)));
  }, [hiddenParetoProviders, paretoProviderEntries]);

  const toggleParetoProvider = (providerKey: string) => {
    setHiddenParetoProviders((prev) =>
      prev.includes(providerKey)
        ? prev.filter((k) => k !== providerKey)
        : [...prev, providerKey],
    );
  };

  const visibleParetoPoints = useMemo(() => {
    const raw = overview?.pareto ?? [];
    const filtered = raw.filter((pt) =>
      getParetoPointProviders(pt).some((prov) => !activeHiddenParetoSet.has(prov)),
    );
    return filtered.map((pt) => {
      const dominated = filtered.some(
        (other) =>
          other.entityKey !== pt.entityKey &&
          other.xValue <= pt.xValue &&
          other.avgScore >= pt.avgScore &&
          (other.xValue < pt.xValue || other.avgScore > pt.avgScore),
      );
      return { ...pt, isParetoOptimal: !dominated };
    });
  }, [overview?.pareto, activeHiddenParetoSet]);

  const paretoOption: EChartsOption = useMemo(() => {
    const frontier = visibleParetoPoints
      .filter((p) => p.isParetoOptimal)
      .sort((a, b) => a.xValue - b.xValue);
    const optimalPts = visibleParetoPoints.filter((p) => p.isParetoOptimal);
    const dominatedPts = visibleParetoPoints.filter((p) => !p.isParetoOptimal);
    const xAxisName = t(
      paretoX === 'modelDurationSec'
        ? 'overview.axisModelDur'
        : paretoX === 'wallClockSec'
          ? 'overview.axisWallClock'
          : paretoX === 'costUsd'
            ? 'overview.axisCost'
            : 'overview.axisReasonTok',
    );
    const toScatterDatum = (p: OverviewResponse['pareto'][number]) => ({
      value: [p.xValue, p.avgScore],
      symbolSize: p.reasoningTokens
        ? Math.max(12, Math.min(34, Math.sqrt(p.reasoningTokens) * 0.14))
        : 16,
      itemStyle: {
        color: p.isParetoOptimal ? '#34d399' : '#38bdf8',
        opacity: p.isParetoOptimal ? 0.92 : 0.8,
        borderColor: '#0f172a',
        borderWidth: 1.5,
      },
      label: {
        show: true,
        position: 'top' as const,
        formatter: p.displayLabel,
        color: p.isParetoOptimal ? '#d1fae5' : '#cbd5e1',
        fontWeight: p.isParetoOptimal ? 600 : 400,
        fontSize: 11,
      },
      meta: p,
    });
    const emphasisConfig = {
      scale: 1.25,
      label: {
        show: true,
        color: '#f8fafc',
        fontWeight: 600 as const,
        backgroundColor: 'rgba(15, 23, 42, 0.92)',
        padding: [2, 6],
        borderRadius: 4,
      },
    };
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        formatter: (params: unknown) => {
          const item = params as { data?: { meta?: OverviewResponse['pareto'][number] } };
          const m = item.data?.meta;
          if (!m) return '';
          return `<strong>${m.displayLabel}</strong><br/>Elo: ${m.elo} · Avg: ${m.avgScore}<br/>${xAxisName}: ${m.xValue}${m.reasoningTokens ? `<br/>Reason Tok: ${m.reasoningTokens.toLocaleString()}` : ''}${m.isParetoOptimal ? `<br/><span style="color:#34d399">${t('overview.paretoOptimalTag')}</span>` : ''}`;
        },
      },
      grid: { left: 56, right: 32, top: 28, bottom: 48 },
      xAxis: {
        type: 'value',
        name: xAxisName,
        nameLocation: 'middle',
        nameGap: 26,
        axisLabel: { color: '#94a3b8' },
        nameTextStyle: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      yAxis: {
        type: 'value',
        name: t('overview.paretoYAxis'),
        nameTextStyle: { color: '#94a3b8' },
        scale: true,
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      series: [
        {
          name: t('overview.paretoLegendFrontier'),
          type: 'line',
          data: frontier.map((p) => [p.xValue, p.avgScore]),
          lineStyle: { color: '#34d399', type: 'dashed', width: 2 },
          symbol: 'none',
          silent: true,
          z: 2,
        },
        {
          name: t('overview.paretoLegendFrontier'),
          type: 'scatter',
          z: 5,
          labelLayout: { moveOverlap: 'shiftY', hideOverlap: true },
          emphasis: emphasisConfig,
          data: optimalPts.map(toScatterDatum),
        },
        {
          name: t('overview.paretoLegendDominated'),
          type: 'scatter',
          z: 3,
          labelLayout: { moveOverlap: 'shiftY', hideOverlap: true },
          emphasis: emphasisConfig,
          data: dominatedPts.map(toScatterDatum),
        },
      ],
    };
  }, [visibleParetoPoints, paretoX, t]);

  const trendOption: EChartsOption = useMemo(() => {
    const ts = overview?.timeSeries;
    const buckets = ts?.buckets ?? [];
    const series = (ts?.series ?? []).map((s, idx) => ({
      name: s.displayLabel,
      type: 'line' as const,
      smooth: true,
      connectNulls: true,
      symbolSize: 7,
      lineStyle: { width: 2.2, color: TREND_COLORS[idx % TREND_COLORS.length] },
      itemStyle: { color: TREND_COLORS[idx % TREND_COLORS.length] },
      data: s.points.map((pt) => (pt ? pt[trendMetric] : null)),
    }));
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { color: '#cbd5e1', fontSize: 11 } },
      grid: { left: 52, right: 24, top: 44, bottom: 32 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLabel: { color: '#cbd5e1' },
      },
      yAxis: {
        type: 'value',
        scale: trendMetric === 'avgScore',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      series,
    };
  }, [overview?.timeSeries, trendMetric]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  };

  const driftStatusMeta = (status: EntityDrift['status']) => {
    if (status === 'degraded') {
      return {
        cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
        label: t('drift.statusDegraded'),
      };
    }
    if (status === 'watch') {
      return {
        cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
        label: t('drift.statusWatch'),
      };
    }
    if (status === 'improved') {
      return {
        cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
        label: t('drift.statusImproved'),
      };
    }
    if (status === 'stable') {
      return {
        cls: 'border-slate-600/60 bg-slate-800/70 text-slate-300',
        label: t('drift.statusStable'),
      };
    }
    return {
      cls: 'border-slate-700/60 bg-slate-900/70 text-slate-400',
      label: t('drift.statusInsufficient'),
    };
  };

  const buildDriftTooltip = (d: EntityDrift): string => {
    const lines = [
      `${t('drift.tooltipRecent')} (n=${d.recent.experimentCount}): ${t('drift.relMargin')} ${formatSigned(d.recent.avgRelativeMargin)} · ${t('drift.avgScore')} ${d.recent.avgScore ?? '—'} · ${t('drift.winRate')} ${d.recent.winRate ?? '—'}% · ${t('drift.failRate')} ${d.recent.failRate ?? '—'}%`,
      `${t('drift.tooltipBaseline')} (n=${d.baseline.experimentCount}): ${t('drift.relMargin')} ${formatSigned(d.baseline.avgRelativeMargin)} · ${t('drift.avgScore')} ${d.baseline.avgScore ?? '—'} · ${t('drift.winRate')} ${d.baseline.winRate ?? '—'}% · ${t('drift.failRate')} ${d.baseline.failRate ?? '—'}%`,
    ];
    if (d.judgeMismatch) lines.push(t('drift.judgeMismatchHint'));
    return lines.join('\n');
  };

  const buildEntityHref = (item: {
    canonicalModelId: string | null;
    provider: string | null;
    harness: string | null;
  }): string | null => {
    if (item.canonicalModelId) {
      return `/profiles/model/${encodeURIComponent(item.canonicalModelId)}${
        item.provider ? `?provider=${encodeURIComponent(item.provider)}` : ''
      }`;
    }
    if (item.harness) {
      return `/profiles/harness/${encodeURIComponent(item.harness)}`;
    }
    return null;
  };

  const confBadge = (level: LeaderboardRow['confidenceLevel'], n: number) => {
    const cls =
      level === 'high'
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
        : level === 'medium'
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          : 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    const label =
      level === 'high'
        ? t('overview.confHigh')
        : level === 'medium'
          ? t('overview.confMedium')
          : t('overview.confLow');
    return (
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] tabular-nums ${cls}`}>
        n={n} · {label}
      </span>
    );
  };

  const spotlightCard = (
    title: string,
    entry: LeaderboardRow | null | undefined,
    icon: React.ReactNode,
    accent: string,
    subMetric: string,
  ) => (
    <div className="panel p-4" style={{ borderTop: `3px solid ${accent}` }}>
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{title}</span>
        <span style={{ color: accent }}>{icon}</span>
      </div>
      <div className="mt-2 truncate text-lg font-bold text-slate-100">{entry?.displayLabel ?? '—'}</div>
      <div className="mt-1 text-xs text-slate-400 tabular-nums">{entry ? subMetric : t('common.noData')}</div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">{t('overview.title')}</h1>
          <p className="mt-1 text-sm text-slate-400">{t('overview.subtitle')}</p>
        </div>
        <a
          href={`/api/export/summary.html?${queryParams}&lang=${i18n.language}`}
          className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
        >
          <Download className="h-4 w-4" />
          {t('common.exportHtml')}
        </a>
      </div>

      {/* Domain isolation strip */}
      <div className="panel p-4">
        <div className="mb-2.5 text-xs font-medium text-slate-400">{t('overview.allDomainsStrip')}</div>
        <div className="flex flex-wrap gap-2">
          {(domainSummaryQuery.data ?? []).map((item) => {
            const active = item.domain.id === domain;
            return (
              <button
                key={item.domain.id}
                type="button"
                onClick={() => {
                  setDomain(item.domain.id);
                  setSelectedTags([]);
                  setHiddenParetoProviders([]);
                }}
                className={`chip-btn ${active ? 'chip-btn-active' : ''}`}
              >
                <span>{isZh ? item.domain.labelZh : item.domain.labelEn}</span>
                <span className="rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
                  {item.experimentCount > 0 ? item.experimentCount : t('overview.noExpYet')}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Multi-dimensional filters */}
      <div className="panel space-y-3 p-4">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
          <label className="text-xs text-slate-400">
            {t('overview.sliceMode')}
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              value={sliceMode}
              onChange={(e) => setSliceMode(e.target.value as typeof sliceMode)}
            >
              <option value="same-agent">{t('overview.sliceSameAgent')}</option>
              <option value="compare-harness">{t('overview.sliceCompareHarness')}</option>
              <option value="compare-provider">{t('overview.sliceCompareProvider')}</option>
              <option value="combined">{t('overview.sliceCombined')}</option>
            </select>
          </label>
          <label className="text-xs text-slate-400">
            {t('overview.harness')}
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              value={harness}
              onChange={(e) => setHarness(e.target.value)}
            >
              <option value="">{t('common.all')}</option>
              {(overview?.meta.availableHarnesses ?? []).map((h) => (
                <option key={h} value={h}>{h}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            {t('overview.model')}
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              value={canonicalModel}
              onChange={(e) => setCanonicalModel(e.target.value)}
            >
              <option value="">{t('common.all')}</option>
              {(overview?.meta.availableModels ?? []).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            {t('overview.provider')}
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              <option value="">{t('common.all')}</option>
              {(overview?.meta.availableProviders ?? []).map((pv) => (
                <option key={pv} value={pv}>{pv}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            {t('overview.judge')}
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              value={judgeModel}
              onChange={(e) => setJudgeModel(e.target.value)}
            >
              <option value="">{t('common.all')}</option>
              {(overview?.meta.allJudges ?? []).map((j) => (
                <option key={j} value={j}>{j}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            {t('overview.purity')}
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              value={purityMode}
              onChange={(e) => setPurityMode(e.target.value as typeof purityMode)}
            >
              <option value="clean">{t('overview.purityCleanOnly')}</option>
              <option value="clean,partial-leak">{t('overview.purityIncludePartial')}</option>
              <option value="clean,partial-leak,tainted">{t('overview.purityAll')}</option>
            </select>
          </label>
        </div>

        <div className="border-t border-slate-800/80 pt-3">
          <TimeRangeBar value={timeRange} onChange={setTimeRange} />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-800/80 pt-3">
          <label
            className={`flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 ${
              sliceMode === 'compare-provider' ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
            }`}
          >
            <input
              type="checkbox"
              disabled={sliceMode === 'compare-provider'}
              checked={mergeProviders && sliceMode !== 'compare-provider'}
              onChange={(e) => setMergeProviders(e.target.checked)}
            />
            {t('overview.mergeProviders')}
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200">
            <input type="checkbox" checked={blindOnly} onChange={(e) => setBlindOnly(e.target.checked)} />
            {t('overview.blindOnly')}
          </label>
          {(overview?.meta.availableTags ?? []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pl-1">
              <span className="mr-1 text-xs text-slate-400">{t('overview.tags')}:</span>
              {overview!.meta.availableTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  className={`chip-btn ${selectedTags.includes(tag) ? 'chip-btn-active' : ''}`}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Transparency banners */}
      {overview?.meta.hasMixedJudges && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t('overview.mixedJudgeWarn', { judges: overview.meta.judgesPresent.join(', ') })}</span>
        </div>
      )}
      {overview?.meta.hasTaintedRuns && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t('overview.taintedWarn')}</span>
        </div>
      )}
      {overview && overview.driftSummary.alerts.length > 0 && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {t('drift.bannerTitle', {
                  from: overview.driftSummary.recentWindow.from.slice(0, 10),
                  to: overview.driftSummary.recentWindow.to.slice(0, 10),
                })}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] tabular-nums">
              {overview.driftSummary.degradedCount > 0 && (
                <span className="rounded-full border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-rose-200">
                  {t('drift.degradedCount', { count: overview.driftSummary.degradedCount })}
                </span>
              )}
              {overview.driftSummary.watchCount > 0 && (
                <span className="rounded-full border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-amber-200">
                  {t('drift.watchCount', { count: overview.driftSummary.watchCount })}
                </span>
              )}
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {overview.driftSummary.alerts.map((alert) => {
              const meta = driftStatusMeta(alert.status);
              const href = buildEntityHref(alert);
              const content = (
                <>
                  <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${meta.cls}`}>
                    {meta.label}
                  </span>
                  <span className="font-semibold text-slate-100">{alert.displayLabel}</span>
                  <span className="text-rose-200 tabular-nums">
                    Δ {formatSigned(alert.deltaRelativeMargin)}
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {t('drift.samplesPair', {
                      recent: alert.recent.experimentCount,
                      baseline: alert.baseline.experimentCount,
                    })}
                  </span>
                  {alert.judgeMismatch && (
                    <span className="text-amber-300" title={t('drift.judgeMismatchHint')}>*</span>
                  )}
                </>
              );
              return href ? (
                <Link
                  key={alert.entityKey}
                  to={href}
                  title={buildDriftTooltip(alert)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 hover:border-sky-400/50"
                >
                  {content}
                </Link>
              ) : (
                <span
                  key={alert.entityKey}
                  title={buildDriftTooltip(alert)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5"
                >
                  {content}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Spotlight Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {spotlightCard(
          t('overview.spotCeiling'),
          overview?.recommendations.ceiling,
          <Award className="h-4 w-4" />,
          '#38bdf8',
          `Elo ${overview?.recommendations.ceiling?.elo ?? '—'} · ${overview?.recommendations.ceiling?.avgScore ?? '—'} pts`,
        )}
        {spotlightCard(
          t('overview.spotReliable'),
          overview?.recommendations.mostReliable,
          <ShieldCheck className="h-4 w-4" />,
          '#34d399',
          `Min ${overview?.recommendations.mostReliable?.minScore ?? '—'} · Fail ${overview?.recommendations.mostReliable?.failRate ?? '—'}%`,
        )}
        {spotlightCard(
          t('overview.spotFastest'),
          overview?.recommendations.fastest,
          <Zap className="h-4 w-4" />,
          '#fbbf24',
          overview?.recommendations.fastest?.avgModelDurationSec !== null
            ? `${overview?.recommendations.fastest?.avgModelDurationSec}s model / ${overview?.recommendations.fastest?.avgScore} pts`
            : `${overview?.recommendations.fastest?.avgWallClockSec ?? '—'}s wall`,
        )}
        {spotlightCard(
          t('overview.spotValue'),
          overview?.recommendations.bestValue,
          <Gauge className="h-4 w-4" />,
          '#a78bfa',
          overview?.recommendations.bestValue?.avgCostUsd
            ? `$${overview.recommendations.bestValue.avgCostUsd}${overview.recommendations.bestValue.costIsEstimated ? ` (${t('common.estimated')})` : ''} · ${overview.recommendations.bestValue.avgScore} pts`
            : `${overview?.recommendations.bestValue?.avgReasoningTokens?.toLocaleString() ?? '—'} tok`,
        )}
      </div>

      {/* Empty state */}
      {!overviewQuery.isLoading && (overview?.leaderboard.length ?? 0) === 0 ? (
        <div className="panel p-10 text-center text-sm text-slate-400">
          <p>{t('overview.emptyDomainHint')}</p>
          <Link
            to="/admin"
            className="mt-3 inline-flex rounded-lg border border-sky-400/40 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-300"
          >
            {t('nav.admin')} →
          </Link>
        </div>
      ) : (
        <>
          {/* Leaderboard Table */}
          <div className="panel overflow-hidden">
            <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">
              {t('overview.leaderboardTitle')}
              <span className="ml-2 text-xs font-normal text-slate-400 tabular-nums">
                ({overview?.meta.experimentCount ?? 0} {t('common.experiments')} · {overview?.meta.runCount ?? 0} {t('common.runs')})
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-slate-900/80 text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5">{t('overview.colRank')}</th>
                    <th className="px-3 py-2.5">{t('overview.colEntity')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colElo')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colWinRate')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colAvg')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colFloor')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colFailRate')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colHardPass')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colLatency')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colReasonTok')}</th>
                    <th className="px-3 py-2.5 text-right">{t('overview.colCost')}</th>
                    <th className="px-3 py-2.5">{t('overview.colDrift')}</th>
                    <th className="px-3 py-2.5">{t('overview.colSamples')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {(overview?.leaderboard ?? []).map((row, idx) => (
                    <tr key={row.entityKey} className="hover:bg-sky-500/5">
                      <td className="px-3 py-2.5 font-semibold text-sky-400 tabular-nums">#{idx + 1}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.canonicalModelId ? (
                            <Link
                              to={`/profiles/model/${encodeURIComponent(row.canonicalModelId)}${
                                row.provider ? `?provider=${encodeURIComponent(row.provider)}` : ''
                              }`}
                              className="font-semibold text-slate-100 hover:text-sky-300"
                            >
                              {row.displayLabel}
                            </Link>
                          ) : row.harness ? (
                            <Link
                              to={`/profiles/harness/${encodeURIComponent(row.harness)}`}
                              className="font-semibold text-slate-100 hover:text-sky-300"
                            >
                              {row.displayLabel}
                            </Link>
                          ) : sliceMode === 'compare-provider' && canonicalModel && row.provider ? (
                            <Link
                              to={`/profiles/model/${encodeURIComponent(canonicalModel)}?provider=${encodeURIComponent(row.provider)}`}
                              className="font-semibold text-slate-100 hover:text-sky-300"
                            >
                              {row.displayLabel}
                            </Link>
                          ) : (
                            <span className="font-semibold text-slate-100">{row.displayLabel}</span>
                          )}
                          {row.providers.length > 1 && (
                            <span
                              title={row.providers.join(', ')}
                              className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200 whitespace-nowrap"
                            >
                              {t('overview.mergedProvidersBadge', { count: row.providers.length })}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className="font-bold text-slate-50">{row.elo}</span>
                        <div className="text-[10px] text-slate-400">
                          [{row.eloLow}, {row.eloHigh}]
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.winRate}%</td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{row.avgScore}</td>
                      <td className="px-3 py-2.5 text-right text-slate-300 tabular-nums">
                        {row.minScore} / {row.p10Score}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className={row.failRate > 0 ? 'text-rose-300' : 'text-emerald-300'}>
                          {row.failRate}%
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {row.hardCheckPassRate !== null ? `${row.hardCheckPassRate}%` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {row.avgModelDurationSec !== null ? `${row.avgModelDurationSec}s` : '—'} /{' '}
                        {row.avgWallClockSec !== null ? `${(row.avgWallClockSec / 60).toFixed(1)}m` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {row.avgReasoningTokens !== null ? row.avgReasoningTokens.toLocaleString() : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {row.avgCostUsd !== null
                          ? `$${row.avgCostUsd.toFixed(3)}${row.costIsEstimated ? '~' : ''}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        {row.drift ? (() => {
                          const meta = driftStatusMeta(row.drift.status);
                          return (
                            <span
                              title={buildDriftTooltip(row.drift)}
                              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] tabular-nums ${meta.cls}`}
                            >
                              <span>{meta.label}</span>
                              {row.drift.deltaRelativeMargin !== null && (
                                <span>{formatSigned(row.drift.deltaRelativeMargin)}</span>
                              )}
                            </span>
                          );
                        })() : '—'}
                      </td>
                      <td className="px-3 py-2.5">{confBadge(row.confidenceLevel, row.sampleCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pareto scatter */}
          <div className="panel p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">{t('overview.paretoTitle')}</h2>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span>{t('overview.paretoX')}:</span>
                <select
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
                  value={paretoX}
                  onChange={(e) => setParetoX(e.target.value as typeof paretoX)}
                >
                  <option value="modelDurationSec">{t('overview.axisModelDur')}</option>
                  <option value="wallClockSec">{t('overview.axisWallClock')}</option>
                  <option value="costUsd">{t('overview.axisCost')}</option>
                  <option value="reasoningTokens">{t('overview.axisReasonTok')}</option>
                </select>
              </div>
            </div>

            <div className="mb-3 space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-300">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                <span className="inline-flex items-center gap-2">
                  <span className="inline-flex items-center">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    <span className="ml-1 inline-block w-5 border-t-2 border-dashed border-emerald-400" />
                  </span>
                  <span className="text-emerald-200">{t('overview.paretoLegendFrontier')}</span>
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
                  <span>{t('overview.paretoLegendDominated')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-0.5">
                    <span className="h-1.5 w-1.5 rounded-full border border-slate-400/80" />
                    <span className="h-2.5 w-2.5 rounded-full border border-slate-400/80" />
                    <span className="h-3.5 w-3.5 rounded-full border border-slate-400/80" />
                  </span>
                  <span>{t('overview.paretoLegendBubble')}</span>
                </span>
              </div>
              <p className="text-[11px] text-slate-400">{t('overview.paretoDesc')}</p>
            </div>

            {showParetoProviderFilter && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="mr-1 text-slate-400">{t('overview.paretoProviders')}:</span>
                {paretoProviderEntries.map((entry) => {
                  const isHidden = activeHiddenParetoSet.has(entry.key);
                  const label =
                    entry.key === UNKNOWN_PARETO_PROVIDER
                      ? t('overview.paretoProviderUnknown')
                      : entry.key;
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      aria-pressed={!isHidden}
                      onClick={() => toggleParetoProvider(entry.key)}
                      className={`chip-btn ${isHidden ? 'opacity-50 line-through' : 'chip-btn-active'}`}
                    >
                      {isHidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      <span>{label}</span>
                      <span className="rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
                        {entry.count}
                      </span>
                    </button>
                  );
                })}
                {activeHiddenParetoSet.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setHiddenParetoProviders([])}
                    className="ml-1 text-[11px] text-sky-300 hover:underline"
                  >
                    {t('overview.paretoShowAllProviders')}
                  </button>
                )}
              </div>
            )}

            {(overview?.pareto.length ?? 0) > 0 && visibleParetoPoints.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 py-14 text-center text-xs text-slate-400">
                <p>{t('overview.paretoAllHidden')}</p>
                <button
                  type="button"
                  onClick={() => setHiddenParetoProviders([])}
                  className="chip-btn chip-btn-active"
                >
                  {t('overview.paretoShowAllProviders')}
                </button>
              </div>
            ) : (
              <EChart option={paretoOption} height={360} />
            )}
          </div>

          {/* Time Trend Comparison */}
          <div className="panel p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">{t('overview.trendTitle')}</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span>{t('overview.trendMetric')}:</span>
                <select
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
                  value={trendMetric}
                  onChange={(e) => setTrendMetric(e.target.value as typeof trendMetric)}
                >
                  <option value="avgRelativeMargin">{t('overview.trendMetricMargin')}</option>
                  <option value="avgScore">{t('overview.trendMetricScore')}</option>
                  <option value="winRate">{t('overview.trendMetricWinRate')}</option>
                </select>
                <span>{t('time.bucket')}:</span>
                <select
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
                  value={trendBucket}
                  onChange={(e) => setTrendBucket(e.target.value as TimeBucket)}
                >
                  <option value="auto">{t('time.bucketAuto')}</option>
                  <option value="day">{t('time.bucketDay')}</option>
                  <option value="week">{t('time.bucketWeek')}</option>
                  <option value="month">{t('time.bucketMonth')}</option>
                </select>
              </div>
            </div>
            {(overview?.timeSeries.buckets.length ?? 0) === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">{t('overview.trendEmpty')}</div>
            ) : (
              <EChart option={trendOption} height={320} />
            )}
          </div>
        </>
      )}

      {/* Recent experiments in this domain */}
      {(expListQuery.data ?? []).length > 0 && (
        <div className="panel overflow-hidden">
          <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">
            {t('overview.recentExperiments')}
          </div>
          <div className="divide-y divide-slate-800/80">
            {(expListQuery.data ?? []).map((exp) => (
              <Link
                key={exp.id}
                to={`/experiments/${encodeURIComponent(exp.id)}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-sky-500/5"
              >
                <div>
                  <div className="font-medium text-slate-100">{exp.title}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span
                      className="inline-flex items-center gap-1 text-slate-300 tabular-nums"
                      title={exp.createdAt}
                    >
                      <Clock className="h-3 w-3 text-slate-400" />
                      {formatExperimentTime(exp.createdAt)}
                    </span>
                    <span>·</span>
                    <span>{exp.experimentMode}</span>
                    <span>·</span>
                    <span>{exp.judgingMode === 'blind' ? t('common.blind') : t('common.open')}</span>
                    <span>·</span>
                    <span>{exp.runCount} {t('common.runs')}</span>
                    <span>·</span>
                    <span>{exp.complexity}</span>
                    {exp.tags.map((tg) => (
                      <span key={tg} className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">#{tg}</span>
                    ))}
                  </div>
                </div>
                <div className="text-right text-xs tabular-nums">
                  <div className="font-semibold text-emerald-300">{exp.topScore ?? '—'} pts</div>
                  <div className="text-slate-400">{exp.topRunLabel ?? ''}</div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
