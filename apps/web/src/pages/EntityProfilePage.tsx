import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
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
  type EntityDrift,
  type EntityTimelinePoint,
  type EntityTimelineResult,
  type HarnessCapItem,
  type LeaderboardRow,
} from '../lib/api.js';

interface ProfilesDirectory {
  mergeProviders: boolean;
  models: Array<{
    id: string;
    provider: string | null;
    providers: string[];
    runCount: number;
    experimentCount: number;
    harnessCount: number;
    avgScore: number;
  }>;
  harnesses: Array<{
    id: string;
    runCount: number;
    experimentCount: number;
    modelCount: number;
    avgScore: number;
    capability: HarnessCapItem | null;
  }>;
}

interface EntityProfileResponse {
  type: 'model' | 'harness';
  id: string;
  selectedProvider: string | null;
  availableProviders: string[];
  availableDomains: string[];
  radarDomain: string;
  mergeProviders: boolean;
  capability: HarnessCapItem | null;
  persona: {
    runCount: number;
    experimentCount: number;
    avgScore: number | null;
    avgTurns: number | null;
    avgToolsPerTurn: number | null;
    toolErrorRate: number | null;
    avgThinkChars: number | null;
    peakThinkChars: number | null;
  };
  telemetryDistribution: Record<string, number>;
  domainBreakdown: Array<{ domain: string; runCount: number; experimentCount: number; avgScore: number; minScore: number }>;
  rubricRadar: Array<{ id: string; labelZh: string; labelEn: string; maxWeight: number; avgScore: number; pct: number }>;
  drift: EntityDrift | null;
  timeline: EntityTimelineResult;
  providerComparison: LeaderboardRow[];
  peerComparison: LeaderboardRow[];
}

function formatSigned(val: number | null | undefined, suffix = ''): string {
  if (val === null || val === undefined) return '—';
  return `${val > 0 ? '+' : ''}${val}${suffix}`;
}

export function EntityProfilePage() {
  const { type, id } = useParams<{ type?: string; id?: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';
  const [tab, setTab] = useState<'models' | 'harnesses'>('models');
  const [mergeProviders, setMergeProviders] = useState(false);
  const [timeRange, setTimeRange] = useState<TimeRangeValue>(DEFAULT_TIME_RANGE);
  const [timelineMetric, setTimelineMetric] = useState<'relativeMargin' | 'totalScore'>('relativeMargin');

  const resolvedDateRange = useMemo(() => resolveTimeRangeQuery(timeRange), [timeRange]);

  const selectedProvider = searchParams.get('provider') ?? '';
  const selectedDomain = searchParams.get('domain') ?? '';

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  };

  const dirQuery = useQuery({
    queryKey: ['profiles-dir', mergeProviders, resolvedDateRange.dateFrom, resolvedDateRange.dateTo],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (mergeProviders) qs.set('mergeProviders', 'true');
      if (resolvedDateRange.dateFrom) qs.set('dateFrom', resolvedDateRange.dateFrom);
      if (resolvedDateRange.dateTo) qs.set('dateTo', resolvedDateRange.dateTo);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return apiJson<ProfilesDirectory>(`/api/analytics/profiles${suffix}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: [
      'profile-detail',
      type,
      id,
      selectedProvider,
      selectedDomain,
      mergeProviders,
      resolvedDateRange.dateFrom,
      resolvedDateRange.dateTo,
    ],
    enabled: Boolean(type && id),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (selectedProvider && type === 'model') qs.set('provider', selectedProvider);
      if (selectedDomain) qs.set('domain', selectedDomain);
      if (mergeProviders) qs.set('mergeProviders', 'true');
      if (resolvedDateRange.dateFrom) qs.set('dateFrom', resolvedDateRange.dateFrom);
      if (resolvedDateRange.dateTo) qs.set('dateTo', resolvedDateRange.dateTo);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return apiJson<EntityProfileResponse>(
        `/api/analytics/entities/${type}/${encodeURIComponent(id ?? '')}${suffix}`,
      );
    },
  });

  const radarOption: EChartsOption = useMemo(() => {
    const dims = detailQuery.data?.rubricRadar ?? [];
    return {
      backgroundColor: 'transparent',
      radar: {
        indicator: dims.map((d) => ({ name: isZh ? d.labelZh : d.labelEn, max: 100 })),
        axisName: { color: '#cbd5e1', fontSize: 12 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.18)' } },
        splitArea: { areaStyle: { color: ['rgba(30,41,59,0.2)', 'rgba(15,23,42,0.2)'] } },
      },
      tooltip: {},
      series: [
        {
          type: 'radar',
          data: [
            {
              value: dims.map((d) => d.pct),
              name: id ?? '',
              areaStyle: { color: 'rgba(56,189,248,0.24)' },
              lineStyle: { color: '#38bdf8', width: 2 },
              itemStyle: { color: '#38bdf8' },
            },
          ],
        },
      ],
    };
  }, [detailQuery.data?.rubricRadar, id, isZh]);

  const domainBarOption: EChartsOption = useMemo(() => {
    const rows = detailQuery.data?.domainBreakdown ?? [];
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' },
      grid: { left: 48, right: 20, top: 20, bottom: 32 },
      xAxis: { type: 'category', data: rows.map((r) => r.domain), axisLabel: { color: '#cbd5e1' } },
      yAxis: { type: 'value', max: 100, axisLabel: { color: '#94a3b8' }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
      series: [
        {
          type: 'bar',
          data: rows.map((r) => r.avgScore),
          barMaxWidth: 42,
          itemStyle: { color: '#818cf8', borderRadius: [6, 6, 0, 0] },
        },
      ],
    };
  }, [detailQuery.data?.domainBreakdown]);

  const timelineOption: EChartsOption = useMemo(() => {
    const tl = detailQuery.data?.timeline;
    const pts = tl?.points ?? [];
    const labels = pts.map((pt) => pt.createdAt.slice(0, 10));
    const scatterData = pts.map((pt, idx) => ({
      value: [idx, timelineMetric === 'relativeMargin' ? pt.relativeMargin : pt.totalScore],
      meta: pt,
    }));
    const rollingData = pts.map((pt) =>
      timelineMetric === 'relativeMargin' ? pt.rollingAvgRelativeMargin : pt.rollingAvgScore,
    );
    const baselineVal =
      timelineMetric === 'relativeMargin'
        ? (tl?.baselineAvgRelativeMargin ?? null)
        : (tl?.baselineAvgScore ?? null);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        formatter: (params: unknown) => {
          const item = params as { data?: { meta?: EntityTimelinePoint }; value?: unknown };
          const pt = item.data?.meta;
          if (!pt) return '';
          return `<strong>${pt.experimentTitle}</strong><br/>${pt.createdAt.slice(0, 10)} · ${pt.effortTier}<br/>${t('profiles.timelineMetricScore')}: ${pt.totalScore} (${pt.grade})<br/>${t('profiles.timelineMetricMargin')}: ${formatSigned(pt.relativeMargin)}`;
        },
      },
      legend: { top: 0, textStyle: { color: '#cbd5e1', fontSize: 11 } },
      grid: { left: 52, right: 24, top: 42, bottom: 32 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: '#cbd5e1' },
      },
      yAxis: {
        type: 'value',
        scale: timelineMetric === 'totalScore',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      series: [
        {
          name: timelineMetric === 'relativeMargin' ? t('profiles.timelineMetricMargin') : t('profiles.timelineMetricScore'),
          type: 'scatter',
          symbolSize: 11,
          itemStyle: { color: '#38bdf8', borderColor: '#0f172a', borderWidth: 1.5 },
          data: scatterData,
        },
        {
          name: t('profiles.timelineRolling', { n: tl?.rollingWindow ?? 5 }),
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { color: '#34d399', width: 2.2 },
          data: rollingData,
          ...(baselineVal !== null
            ? {
                markLine: {
                  symbol: 'none',
                  lineStyle: { color: '#fbbf24', type: 'dashed', width: 1.5 },
                  label: {
                    color: '#fbbf24',
                    formatter: `${t('profiles.timelineBaseline')}: ${baselineVal}`,
                  },
                  data: [{ yAxis: baselineVal }],
                },
              }
            : {}),
        },
      ],
    };
  }, [detailQuery.data?.timeline, timelineMetric, t]);

  const handleTimelineClick = (params: unknown) => {
    const item = params as { data?: { meta?: EntityTimelinePoint } };
    const expId = item.data?.meta?.experimentId;
    if (expId) {
      navigate(`/experiments/${encodeURIComponent(expId)}`);
    }
  };

  if (!type || !id) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">{t('profiles.title')}</h1>
          <p className="mt-1 text-sm text-slate-400">{t('profiles.subtitle')}</p>
        </div>
        <div className="panel p-3.5">
          <TimeRangeBar value={timeRange} onChange={setTimeRange} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button type="button" onClick={() => setTab('models')} className={`chip-btn ${tab === 'models' ? 'chip-btn-active' : ''}`}>
              {t('profiles.modelsTab')} ({dirQuery.data?.models.length ?? 0})
            </button>
            <button type="button" onClick={() => setTab('harnesses')} className={`chip-btn ${tab === 'harnesses' ? 'chip-btn-active' : ''}`}>
              {t('profiles.harnessesTab')} ({dirQuery.data?.harnesses.length ?? 0})
            </button>
          </div>
          {tab === 'models' && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={mergeProviders}
                onChange={(e) => setMergeProviders(e.target.checked)}
              />
              {t('profiles.mergeProviders')}
            </label>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tab === 'models'
            ? (dirQuery.data?.models ?? []).map((m) => (
                <Link
                  key={`${m.id}::${m.provider ?? 'merged'}`}
                  to={`/profiles/model/${encodeURIComponent(m.id)}${
                    m.provider ? `?provider=${encodeURIComponent(m.provider)}` : ''
                  }`}
                  className="panel p-4 hover:border-sky-400/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-100">{m.id}</span>
                      {m.provider && (
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200">
                          {m.provider}
                        </span>
                      )}
                      {!m.provider && m.providers.length > 1 && (
                        <span
                          title={m.providers.join(', ')}
                          className="rounded border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-200"
                        >
                          {t('profiles.providersCount', { count: m.providers.length })}
                        </span>
                      )}
                    </div>
                    <span className="text-sm font-bold text-sky-300 tabular-nums">{m.avgScore}</span>
                  </div>
                  <div className="mt-2 text-xs text-slate-400 tabular-nums">
                    {m.runCount} {t('common.runs')} · {m.experimentCount} {t('common.experiments')} · {m.harnessCount} harnesses
                  </div>
                </Link>
              ))
            : (dirQuery.data?.harnesses ?? []).map((h) => (
                <Link key={h.id} to={`/profiles/harness/${encodeURIComponent(h.id)}`} className="panel p-4 hover:border-sky-400/50">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-100">{h.id}</span>
                    <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-200">
                      {h.capability?.maxTelemetryTier ?? 'L1'}
                    </span>
                  </div>
                  <div className="mt-2 text-xs text-slate-400 tabular-nums">
                    {h.runCount} {t('common.runs')} · {h.modelCount} models · Avg {h.avgScore}
                  </div>
                </Link>
              ))}
        </div>
      </div>
    );
  }

  const p = detailQuery.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/profiles" className="text-xs text-sky-400 hover:underline">← {t('common.back')}</Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold text-slate-50">
            <span>{id}</span>
            {type === 'model' && p?.selectedProvider && (
              <span className="rounded-full border border-indigo-400/40 bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-200">
                {p.selectedProvider}
              </span>
            )}
            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-300">
              {type}
            </span>
          </h1>
        </div>
        {type === 'harness' && (
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={mergeProviders}
              onChange={(e) => setMergeProviders(e.target.checked)}
            />
            {t('profiles.mergeProviders')}
          </label>
        )}
      </div>

      <div className="panel p-3.5">
        <TimeRangeBar value={timeRange} onChange={setTimeRange} />
      </div>

      {p && type === 'model' && (p.availableProviders.length > 0 || p.availableDomains.length > 1) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {p.availableProviders.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateParam('provider', '')}
                className={`chip-btn ${!selectedProvider ? 'chip-btn-active' : ''}`}
              >
                {t('profiles.allProvidersMerged')}
              </button>
              {p.availableProviders.map((pv) => (
                <button
                  key={pv}
                  type="button"
                  onClick={() => updateParam('provider', pv)}
                  className={`chip-btn ${selectedProvider.toLowerCase() === pv ? 'chip-btn-active' : ''}`}
                >
                  {pv}
                </button>
              ))}
            </div>
          )}
          {p.availableDomains.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {p.availableDomains.map((dom) => (
                <button
                  key={dom}
                  type="button"
                  onClick={() => updateParam('domain', dom)}
                  className={`chip-btn ${p.radarDomain === dom ? 'chip-btn-active' : ''}`}
                >
                  {dom}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {p && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="panel p-4"><div className="text-xs text-slate-400">{t('overview.colAvg')}</div><div className="mt-1 text-xl font-bold text-sky-300 tabular-nums">{p.persona.avgScore ?? '—'}</div></div>
            <div className="panel p-4"><div className="text-xs text-slate-400">{t('profiles.avgTurns')}</div><div className="mt-1 text-xl font-bold tabular-nums">{p.persona.avgTurns ?? '—'}</div></div>
            <div className="panel p-4"><div className="text-xs text-slate-400">{t('profiles.toolsPerTurn')}</div><div className="mt-1 text-xl font-bold tabular-nums">{p.persona.avgToolsPerTurn ?? '—'}</div></div>
            <div className="panel p-4"><div className="text-xs text-slate-400">{t('profiles.toolErrorRate')}</div><div className="mt-1 text-xl font-bold tabular-nums">{p.persona.toolErrorRate !== null ? `${p.persona.toolErrorRate}%` : '—'}</div></div>
            <div className="panel p-4"><div className="text-xs text-slate-400">{t('profiles.peakThinkChars')}</div><div className="mt-1 text-xl font-bold tabular-nums">{p.persona.peakThinkChars?.toLocaleString() ?? '—'}</div></div>
          </div>

          {p.drift && (() => {
            const status = p.drift.status;
            const badgeCls =
              status === 'degraded'
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                : status === 'watch'
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : status === 'improved'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-600/60 bg-slate-800/70 text-slate-300';
            const badgeLabel =
              status === 'degraded'
                ? t('drift.statusDegraded')
                : status === 'watch'
                  ? t('drift.statusWatch')
                  : status === 'improved'
                    ? t('drift.statusImproved')
                    : status === 'stable'
                      ? t('drift.statusStable')
                      : t('drift.statusInsufficient');
            return (
              <div className="panel p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">{t('profiles.driftCardTitle')}</h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {t('profiles.driftWindowHint', { domain: p.radarDomain })}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    <span className={`rounded-full border px-2.5 py-0.5 font-medium ${badgeCls}`}>
                      {badgeLabel}
                    </span>
                    <span className="text-slate-400">
                      {t('drift.samplesPair', {
                        recent: p.drift.recent.experimentCount,
                        baseline: p.drift.baseline.experimentCount,
                      })}
                    </span>
                  </div>
                </div>
                <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4 tabular-nums">
                  <div className="rounded-lg bg-slate-900/70 p-3">
                    <div className="text-slate-400">Δ {t('drift.relMargin')}</div>
                    <div className={`mt-1 text-lg font-bold ${(p.drift.deltaRelativeMargin ?? 0) < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                      {formatSigned(p.drift.deltaRelativeMargin)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatSigned(p.drift.recent.avgRelativeMargin)} vs {formatSigned(p.drift.baseline.avgRelativeMargin)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 p-3">
                    <div className="text-slate-400">Δ {t('drift.avgScore')}</div>
                    <div className="mt-1 text-lg font-bold text-slate-100">{formatSigned(p.drift.deltaAvgScore)}</div>
                    <div className="text-[11px] text-slate-400">
                      {p.drift.recent.avgScore ?? '—'} vs {p.drift.baseline.avgScore ?? '—'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 p-3">
                    <div className="text-slate-400">Δ {t('drift.winRate')}</div>
                    <div className="mt-1 text-lg font-bold text-slate-100">{formatSigned(p.drift.deltaWinRate, 'pp')}</div>
                    <div className="text-[11px] text-slate-400">
                      {p.drift.recent.winRate ?? '—'}% vs {p.drift.baseline.winRate ?? '—'}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 p-3">
                    <div className="text-slate-400">Δ {t('drift.failRate')}</div>
                    <div className={`mt-1 text-lg font-bold ${(p.drift.deltaFailRate ?? 0) > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                      {formatSigned(p.drift.deltaFailRate, 'pp')}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {p.drift.recent.failRate ?? '—'}% vs {p.drift.baseline.failRate ?? '—'}%
                    </div>
                  </div>
                </div>
                {p.drift.judgeMismatch && (
                  <div className="mt-2.5 text-[11px] text-amber-300">{t('drift.judgeMismatchHint')}</div>
                )}
              </div>
            );
          })()}

          <div className="panel p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">{t('profiles.timelineTitle')} ({p.radarDomain})</h2>
                <p className="mt-0.5 text-xs text-slate-400">{t('profiles.timelineHint')}</p>
              </div>
              <select
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
                value={timelineMetric}
                onChange={(e) => setTimelineMetric(e.target.value as typeof timelineMetric)}
              >
                <option value="relativeMargin">{t('profiles.timelineMetricMargin')}</option>
                <option value="totalScore">{t('profiles.timelineMetricScore')}</option>
              </select>
            </div>
            {p.timeline.points.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">{t('profiles.timelineEmpty')}</div>
            ) : (
              <EChart option={timelineOption} height={320} onChartClick={handleTimelineClick} />
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="panel p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-100">{t('profiles.rubricRadar')} ({p.radarDomain})</h2>
              <EChart option={radarOption} height={300} />
            </div>
            <div className="panel p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-100">{t('profiles.domainDist')}</h2>
              <EChart option={domainBarOption} height={300} />
            </div>
          </div>

          {p.capability && (
            <div className="panel p-5 text-xs text-slate-300">
              <h2 className="mb-2 text-sm font-semibold text-slate-100">{t('profiles.capabilityCard')}</h2>
              <p className="text-slate-400">{isZh ? p.capability.notesZh : p.capability.notesEn}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded bg-slate-800 px-2 py-1">Max: {p.capability.maxTelemetryTier}</span>
                <span className="rounded bg-slate-800 px-2 py-1">Thinking: {p.capability.supportsThinkingText}</span>
                <span className="rounded bg-slate-800 px-2 py-1">Reasoning Tok: {p.capability.supportsReasoningTokens}</span>
                <span className="rounded bg-slate-800 px-2 py-1">Latency: {p.capability.supportsModelDuration}</span>
                <span className="rounded bg-slate-800 px-2 py-1">Path: {p.capability.defaultLogPath}</span>
              </div>
            </div>
          )}

          {type === 'model' && p.providerComparison.length > 0 && (
            <div className="panel overflow-hidden">
              <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">
                {t('profiles.providerCompareTitle')} ({p.radarDomain})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-900/80 text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">{t('overview.colEntity')}</th>
                      <th className="px-4 py-2.5 text-right">Elo</th>
                      <th className="px-4 py-2.5 text-right">{t('overview.colAvg')}</th>
                      <th className="px-4 py-2.5 text-right">{t('overview.colFloor')}</th>
                      <th className="px-4 py-2.5 text-right">{t('overview.colFailRate')}</th>
                      <th className="px-4 py-2.5 text-right">{t('profiles.toolErrorRate')}</th>
                      <th className="px-4 py-2.5 text-right">{t('overview.colReasonTok')}</th>
                      <th className="px-4 py-2.5 text-right">{t('overview.colLatency')}</th>
                      <th className="px-4 py-2.5 text-right">n</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 tabular-nums">
                    {p.providerComparison.map((row) => {
                      const active = row.provider !== null && row.provider === selectedProvider.toLowerCase();
                      return (
                        <tr
                          key={row.entityKey}
                          onClick={() => {
                            if (row.provider && row.provider !== 'unknown') {
                              updateParam('provider', row.provider);
                            }
                          }}
                          className={`cursor-pointer hover:bg-sky-500/10 ${active ? 'bg-sky-500/10' : ''}`}
                        >
                          <td className="px-4 py-2.5 font-semibold text-slate-100">{row.displayLabel}</td>
                          <td className="px-4 py-2.5 text-right">{row.elo}</td>
                          <td className="px-4 py-2.5 text-right">{row.avgScore}</td>
                          <td className="px-4 py-2.5 text-right">{row.minScore} / {row.p10Score}</td>
                          <td className="px-4 py-2.5 text-right">{row.failRate}%</td>
                          <td className="px-4 py-2.5 text-right">{row.toolErrorRate !== null ? `${row.toolErrorRate}%` : '—'}</td>
                          <td className="px-4 py-2.5 text-right">{row.avgReasoningTokens?.toLocaleString() ?? '—'}</td>
                          <td className="px-4 py-2.5 text-right">{row.avgModelDurationSec !== null ? `${row.avgModelDurationSec}s` : '—'}</td>
                          <td className="px-4 py-2.5 text-right">{row.sampleCount}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="panel overflow-hidden">
            <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">
              {t('profiles.peerTitle')} ({p.radarDomain})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-slate-900/80 text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">{t('overview.colEntity')}</th>
                    <th className="px-4 py-2.5 text-right">Elo</th>
                    <th className="px-4 py-2.5 text-right">{t('overview.colAvg')}</th>
                    <th className="px-4 py-2.5 text-right">{t('overview.colFloor')}</th>
                    <th className="px-4 py-2.5 text-right">{t('overview.colReasonTok')}</th>
                    <th className="px-4 py-2.5 text-right">n</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 tabular-nums">
                  {p.peerComparison.map((row) => (
                    <tr key={row.entityKey}>
                      <td className="px-4 py-2.5 font-semibold text-slate-100">{row.displayLabel}</td>
                      <td className="px-4 py-2.5 text-right">{row.elo}</td>
                      <td className="px-4 py-2.5 text-right">{row.avgScore}</td>
                      <td className="px-4 py-2.5 text-right">{row.minScore} / {row.p10Score}</td>
                      <td className="px-4 py-2.5 text-right">{row.avgReasoningTokens?.toLocaleString() ?? '—'}</td>
                      <td className="px-4 py-2.5 text-right">{row.sampleCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
