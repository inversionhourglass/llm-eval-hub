import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, TrendingDown, TrendingUp } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../components/EChart.js';
import {
  DEFAULT_TIME_RANGE,
  TimeRangeBar,
  resolveTimeRangeQuery,
  type TimeRangeValue,
} from '../components/TimeRangeBar.js';
import { apiJson, type DomainDef, type EffortScalingResponse } from '../lib/api.js';

const TIERS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
const COLORS = ['#38bdf8', '#fbbf24', '#a78bfa', '#34d399', '#f472b6', '#60a5fa'];

export function EffortScalingPage() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';
  const [domain, setDomain] = useState('');
  const [provider, setProvider] = useState('');
  const [mergeProviders, setMergeProviders] = useState(false);
  const [yMetric, setYMetric] = useState<'avgScore' | 'avgReasoningTokens' | 'avgModelDurationSec' | 'avgCostUsd'>('avgScore');
  const [timeRange, setTimeRange] = useState<TimeRangeValue>(DEFAULT_TIME_RANGE);

  const resolvedDateRange = useMemo(() => resolveTimeRangeQuery(timeRange), [timeRange]);

  const domainsQuery = useQuery({
    queryKey: ['domains'],
    queryFn: () => apiJson<DomainDef[]>('/api/taxonomy/domains'),
  });

  const scalingQuery = useQuery({
    queryKey: ['effort-scaling', domain, provider, mergeProviders, resolvedDateRange.dateFrom, resolvedDateRange.dateTo],
    queryFn: () => {
      const p = new URLSearchParams();
      if (domain) p.set('domain', domain);
      if (provider) p.set('provider', provider);
      if (mergeProviders) p.set('mergeProviders', 'true');
      if (resolvedDateRange.dateFrom) p.set('dateFrom', resolvedDateRange.dateFrom);
      if (resolvedDateRange.dateTo) p.set('dateTo', resolvedDateRange.dateTo);
      p.set('purity', 'clean,partial-leak,tainted');
      return apiJson<EffortScalingResponse>(`/api/analytics/effort-scaling?${p.toString()}`);
    },
  });

  const option: EChartsOption = useMemo(() => {
    const series = (scalingQuery.data?.series ?? []).map((s, idx) => {
      const pointByTier = new Map(s.points.map((p) => [p.effortTier, p]));
      return {
        name: `${s.canonicalModelId}${s.provider ? ` [${s.provider}]` : ''} @ ${s.harness}`,
        type: 'line' as const,
        smooth: true,
        connectNulls: true,
        lineStyle: { width: 2.5, color: COLORS[idx % COLORS.length] },
        itemStyle: { color: COLORS[idx % COLORS.length] },
        symbolSize: 8,
        data: TIERS.map((tier) => {
          const pt = pointByTier.get(tier);
          if (!pt) return null;
          return pt[yMetric];
        }),
      };
    });

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { color: '#cbd5e1', fontSize: 12 } },
      grid: { left: 56, right: 24, top: 42, bottom: 32 },
      xAxis: {
        type: 'category',
        data: [...TIERS],
        axisLabel: { color: '#cbd5e1' },
      },
      yAxis: {
        type: 'value',
        scale: yMetric === 'avgScore',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      series,
    };
  }, [scalingQuery.data?.series, yMetric]);

  const transitions = useMemo(
    () => (scalingQuery.data?.series ?? []).flatMap((s) => s.transitions),
    [scalingQuery.data?.series],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">{t('effort.title')}</h1>
          <p className="mt-1 text-sm text-slate-400">{t('effort.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <select
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
          >
            <option value="">{t('common.all')}</option>
            {(domainsQuery.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>{isZh ? d.labelZh : d.labelEn}</option>
            ))}
          </select>
          <select
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">{t('effort.provider')}: {t('common.all')}</option>
            {(scalingQuery.data?.meta.availableProviders ?? []).map((pv) => (
              <option key={pv} value={pv}>{pv}</option>
            ))}
          </select>
          <select
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
            value={yMetric}
            onChange={(e) => setYMetric(e.target.value as typeof yMetric)}
          >
            <option value="avgScore">{t('effort.metricScore')}</option>
            <option value="avgReasoningTokens">{t('effort.metricReasonTok')}</option>
            <option value="avgModelDurationSec">{t('effort.metricModelDur')}</option>
            <option value="avgCostUsd">{t('effort.metricCost')}</option>
          </select>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-200">
            <input
              type="checkbox"
              checked={mergeProviders}
              onChange={(e) => setMergeProviders(e.target.checked)}
            />
            {t('effort.mergeProviders')}
          </label>
        </div>
      </div>

      <div className="panel p-3.5">
        <TimeRangeBar value={timeRange} onChange={setTimeRange} />
      </div>

      {(scalingQuery.data?.regressions ?? []).length > 0 && (
        <div className="space-y-2">
          {scalingQuery.data!.regressions.map((reg, i) => (
            <div
              key={`${reg.canonicalModelId}-${reg.provider ?? 'none'}-${reg.harness}-${reg.fromTier}-${reg.toTier}-${i}`}
              className="flex items-center gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <span className="font-semibold">{t('effort.regressionTitle')}: </span>
                {t('effort.regressionDesc', {
                  model: reg.provider ? `${reg.canonicalModelId} [${reg.provider}]` : reg.canonicalModelId,
                  harness: reg.harness,
                  from: reg.fromTier,
                  to: reg.toTier,
                  deltaTok: reg.deltaReasoningTokens?.toLocaleString() ?? '?',
                  deltaScore: reg.deltaScore,
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {(scalingQuery.data?.series.length ?? 0) === 0 ? (
        <div className="panel p-10 text-center text-sm text-slate-400">{t('effort.noPairs')}</div>
      ) : (
        <>
          <div className="panel p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">{t('effort.chartTitle')}</h2>
              <span className="text-xs text-slate-400 tabular-nums">
                {t('effort.pairedCount')}: {scalingQuery.data?.pairedExperimentCount ?? 0}
              </span>
            </div>
            <EChart option={option} height={360} />
          </div>

          <div className="panel overflow-hidden">
            <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">
              {t('effort.tableTitle')}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-slate-900/80 text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">{t('effort.colModel')}</th>
                    <th className="px-4 py-2.5">{t('effort.colProvider')}</th>
                    <th className="px-4 py-2.5">{t('effort.colHarness')}</th>
                    <th className="px-4 py-2.5">{t('effort.colTransition')}</th>
                    <th className="px-4 py-2.5 text-right">{t('effort.colPairs')}</th>
                    <th className="px-4 py-2.5 text-right">{t('effort.colDeltaScore')}</th>
                    <th className="px-4 py-2.5 text-right">{t('effort.colDeltaDur')}</th>
                    <th className="px-4 py-2.5 text-right">{t('effort.colDeltaTok')}</th>
                    <th className="px-4 py-2.5 text-right">{t('effort.colDeltaCost')}</th>
                    <th className="px-4 py-2.5 text-right">{t('effort.colRoi')}</th>
                    <th className="px-4 py-2.5">{t('effort.colFlag')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 tabular-nums">
                  {transitions.map((tr, idx) => (
                    <tr key={`${tr.canonicalModelId}-${tr.provider ?? 'none'}-${tr.harness}-${tr.fromTier}-${tr.toTier}-${idx}`}>
                      <td className="px-4 py-2.5 font-semibold text-slate-100">{tr.canonicalModelId}</td>
                      <td className="px-4 py-2.5 text-slate-300">
                        {tr.provider ?? (mergeProviders ? t('effort.mergedLabel') : '—')}
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">{tr.harness}</td>
                      <td className="px-4 py-2.5">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5">{tr.fromTier}</span>
                        <span className="mx-1 text-slate-500">→</span>
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-200">{tr.toTier}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">{tr.pairedCount}</td>
                      <td className={`px-4 py-2.5 text-right font-semibold ${tr.deltaScore >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {tr.deltaScore >= 0 ? `+${tr.deltaScore}` : tr.deltaScore}
                      </td>
                      <td className="px-4 py-2.5 text-right">{tr.deltaModelDurationSec !== null ? `${tr.deltaModelDurationSec >= 0 ? '+' : ''}${tr.deltaModelDurationSec}s` : '—'}</td>
                      <td className="px-4 py-2.5 text-right">{tr.deltaReasoningTokens !== null ? `${tr.deltaReasoningTokens >= 0 ? '+' : ''}${tr.deltaReasoningTokens.toLocaleString()}` : '—'}</td>
                      <td className="px-4 py-2.5 text-right">{tr.deltaCostUsd !== null ? `${tr.deltaCostUsd >= 0 ? '+' : ''}$${tr.deltaCostUsd}` : '—'}</td>
                      <td className="px-4 py-2.5 text-right">{tr.scorePer10kReasoningTokens !== null ? tr.scorePer10kReasoningTokens : '—'}</td>
                      <td className="px-4 py-2.5">
                        {tr.isOverthinkingRegression ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-300">
                            <TrendingDown className="h-3 w-3" /> {t('effort.flagRegression')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                            <TrendingUp className="h-3 w-3" /> {t('effort.flagGain')}
                          </span>
                        )}
                      </td>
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
