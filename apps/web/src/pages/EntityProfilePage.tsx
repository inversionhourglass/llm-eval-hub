import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { EChartsOption } from 'echarts';
import { EChart } from '../components/EChart.js';
import { apiJson, type HarnessCapItem, type LeaderboardRow } from '../lib/api.js';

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
  providerComparison: LeaderboardRow[];
  peerComparison: LeaderboardRow[];
}

export function EntityProfilePage() {
  const { type, id } = useParams<{ type?: string; id?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';
  const [tab, setTab] = useState<'models' | 'harnesses'>('models');
  const [mergeProviders, setMergeProviders] = useState(false);

  const selectedProvider = searchParams.get('provider') ?? '';
  const selectedDomain = searchParams.get('domain') ?? '';

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  };

  const dirQuery = useQuery({
    queryKey: ['profiles-dir', mergeProviders],
    queryFn: () =>
      apiJson<ProfilesDirectory>(
        `/api/analytics/profiles${mergeProviders ? '?mergeProviders=true' : ''}`,
      ),
  });

  const detailQuery = useQuery({
    queryKey: ['profile-detail', type, id, selectedProvider, selectedDomain, mergeProviders],
    enabled: Boolean(type && id),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (selectedProvider && type === 'model') qs.set('provider', selectedProvider);
      if (selectedDomain) qs.set('domain', selectedDomain);
      if (mergeProviders) qs.set('mergeProviders', 'true');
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

  if (!type || !id) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">{t('profiles.title')}</h1>
          <p className="mt-1 text-sm text-slate-400">{t('profiles.subtitle')}</p>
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
