import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Columns2, Download, Eye, EyeOff, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../components/EChart.js';
import { apiJson, type ExperimentDetailResponse, type ThinkingTurnItem } from '../lib/api.js';

function gradeClass(grade: string): string {
  if (grade === 'S') return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (grade.startsWith('A')) return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  if (grade.startsWith('B')) return 'bg-amber-500/20 text-amber-200 border-amber-500/40';
  return 'bg-rose-500/20 text-rose-200 border-rose-500/40';
}

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={idx} className="rounded bg-yellow-300 px-0.5 text-slate-950">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

function ThinkingPane({
  experimentId,
  runKey,
  runLabel,
  search,
  hasThinking,
  noThinkingHint,
  turnLabel,
}: {
  experimentId: string;
  runKey: string;
  runLabel: string;
  search: string;
  hasThinking: boolean;
  noThinkingHint: string;
  turnLabel: string;
}) {
  const q = useQuery({
    queryKey: ['thinking', experimentId, runKey],
    enabled: Boolean(runKey && hasThinking),
    queryFn: () =>
      apiJson<{ turns: ThinkingTurnItem[] }>(
        `/api/experiments/${encodeURIComponent(experimentId)}/artifacts/thinking/${encodeURIComponent(runKey)}`,
      ),
  });

  const filteredTurns = useMemo(() => {
    const turns = q.data?.turns ?? [];
    const kw = search.trim().toLowerCase();
    return turns.filter((turn) => {
      if (!kw) return turn.think.trim().length > 0 || turn.text.trim().length > 0;
      return (
        turn.think.toLowerCase().includes(kw) ||
        turn.text.toLowerCase().includes(kw) ||
        turn.tools.some((t) => t.summary.toLowerCase().includes(kw) || t.name.toLowerCase().includes(kw))
      );
    });
  }, [q.data?.turns, search]);

  if (!hasThinking) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-6 text-center text-xs text-slate-400">
        {noThinkingHint}
      </div>
    );
  }

  return (
    <div className="max-h-[680px] overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="sticky top-0 z-10 mb-3 flex items-center justify-between border-b border-slate-800 bg-slate-950/95 pb-2 text-xs">
        <span className="font-semibold text-sky-300">{runLabel}</span>
        <span className="text-slate-400 tabular-nums">{filteredTurns.length} turns</span>
      </div>
      {q.isLoading && <div className="py-8 text-center text-xs text-slate-400">Loading...</div>}
      <div className="space-y-2.5">
        {filteredTurns.map((turn) => (
          <details
            key={turn.turn}
            open={Boolean(search.trim()) || turn.turn <= 3}
            className="rounded-lg border border-slate-800 bg-slate-900/75"
          >
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs select-none hover:bg-sky-500/5">
              <span className="font-semibold text-slate-200">
                {turnLabel} #{turn.turn}
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {turn.reasonTok ? `${turn.reasonTok.toLocaleString()} tok` : ''}
                {turn.durMs ? ` · ${(turn.durMs / 1000).toFixed(1)}s` : ''}
                {turn.tools.length > 0 ? ` · ${turn.tools.length} tools` : ''}
              </span>
            </summary>
            <div className="space-y-2 border-t border-slate-800 p-3 text-xs">
              {turn.think && (
                <pre className="whitespace-pre-wrap break-words font-sans leading-relaxed text-sky-100/90">
                  {highlightText(turn.think, search)}
                </pre>
              )}
              {turn.text && (
                <div className="rounded border-l-2 border-emerald-400 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-100 whitespace-pre-wrap">
                  {highlightText(turn.text, search)}
                </div>
              )}
              {turn.tools.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {turn.tools.map((tool, i) => (
                    <span
                      key={i}
                      className={`max-w-full truncate rounded px-2 py-0.5 font-mono text-[11px] ${
                        tool.isError
                          ? 'bg-rose-500/20 text-rose-200'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                      title={tool.summary}
                    >
                      {tool.name}: {tool.summary}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}

function OptionalDiffBlock({
  experimentId,
  runKey,
  label,
}: {
  experimentId: string;
  runKey: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const diffQuery = useQuery({
    queryKey: ['diff', experimentId, runKey],
    enabled: open,
    queryFn: () =>
      apiJson<{ patch: string }>(
        `/api/experiments/${encodeURIComponent(experimentId)}/artifacts/diff/${encodeURIComponent(runKey)}`,
      ),
  });

  return (
    <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)} className="mt-3">
      <summary className="cursor-pointer text-xs text-slate-400 hover:text-sky-300">{label}</summary>
      <pre className="mt-2 max-h-96 overflow-auto rounded-lg border border-slate-800 bg-[#090e1a] p-3 font-mono text-[11px] text-slate-300">
        {diffQuery.isLoading ? 'Loading...' : diffQuery.data?.patch ?? ''}
      </pre>
    </details>
  );
}

export function ExperimentDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';
  const queryClient = useQueryClient();

  const [selectedEvalId, setSelectedEvalId] = useState<string>('');
  const [sanitizedPreview, setSanitizedPreview] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [leftRunKey, setLeftRunKey] = useState('');
  const [rightRunKey, setRightRunKey] = useState('');
  const [search, setSearch] = useState('');
  const [calOpen, setCalOpen] = useState(false);
  const [calScores, setCalScores] = useState<Record<string, number>>({});
  const [calNote, setCalNote] = useState('');
  const [calSetPrimary, setCalSetPrimary] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['experiment', id],
    enabled: Boolean(id),
    queryFn: () => apiJson<ExperimentDetailResponse>(`/api/experiments/${encodeURIComponent(id)}`),
  });

  const promptQuery = useQuery({
    queryKey: ['prompt', id],
    enabled: Boolean(id && detailQuery.data?.experiment.hasSensitiveArtifacts && !sanitizedPreview),
    queryFn: () =>
      apiJson<{ prompt: string }>(`/api/experiments/${encodeURIComponent(id)}/artifacts/prompt`).catch(
        () => ({ prompt: '' }),
      ),
  });

  const purgeMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/experiments/${encodeURIComponent(id)}/artifacts`, { method: 'DELETE' }),
    onSuccess: () => {
      setToast(t('detail.purgedOk'));
      void queryClient.invalidateQueries({ queryKey: ['experiment', id] });
      void queryClient.invalidateQueries({ queryKey: ['prompt', id] });
    },
  });

  const calibrateMutation = useMutation({
    mutationFn: () => {
      const active = detailQuery.data?.evaluations.find((e) => e.id === selectedEvalId) ??
        detailQuery.data?.evaluations.find((e) => e.isPrimary) ??
        detailQuery.data?.evaluations[0];
      return apiJson(`/api/experiments/${encodeURIComponent(id)}/evaluations`, {
        method: 'POST',
        body: JSON.stringify({
          kind: 'human-calibrated',
          setPrimary: calSetPrimary,
          parentEvaluationId: active?.id,
          judge: { agent: 'human', model: 'human-reviewer' },
          judgingMode: 'open',
          summaryMarkdown: calNote || undefined,
          runScores: (active?.runScores ?? []).map((s) => ({
            runId: s.runId,
            totalScore: calScores[s.runId] ?? s.totalScore,
            dimensionScores: s.dimensionScores,
            subtitle: s.subtitle,
            pros: s.pros,
            cons: s.cons,
            calibrationNote: calNote || undefined,
          })),
        }),
      });
    },
    onSuccess: () => {
      setCalOpen(false);
      setCalNote('');
      setSelectedEvalId('');
      void queryClient.invalidateQueries({ queryKey: ['experiment', id] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  const detail = detailQuery.data;
  const activeEval = useMemo(() => {
    if (!detail) return undefined;
    return (
      detail.evaluations.find((e) => e.id === selectedEvalId) ??
      detail.evaluations.find((e) => e.isPrimary) ??
      detail.evaluations[0]
    );
  }, [detail, selectedEvalId]);

  const scoreMap = useMemo(
    () => new Map(activeEval?.runScores.map((s) => [s.runId, s]) ?? []),
    [activeEval],
  );

  const orderedRuns = useMemo(() => {
    if (!detail) return [];
    return [...detail.runs].sort(
      (a, b) => (scoreMap.get(a.id)?.rank ?? 999) - (scoreMap.get(b.id)?.rank ?? 999),
    );
  }, [detail, scoreMap]);

  const activeLeft = leftRunKey || orderedRuns[0]?.id || '';
  const activeRight = rightRunKey || orderedRuns[1]?.id || orderedRuns[0]?.id || '';

  const reasonBarOption: EChartsOption = useMemo(() => {
    const tierColors: Record<string, string> = {
      none: '#94a3b8',
      minimal: '#38bdf8',
      low: '#60a5fa',
      medium: '#34d399',
      high: '#818cf8',
      xhigh: '#c084fc',
      max: '#f472b6',
      custom: '#fbbf24',
    };
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' },
      grid: { left: 56, right: 20, top: 20, bottom: 52 },
      xAxis: {
        type: 'category',
        data: orderedRuns.map((r) => `${r.canonicalModelId}\n(${r.effortTier})`),
        axisLabel: { color: '#cbd5e1', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 38,
          data: orderedRuns.map((r) => ({
            value: r.reasoningTokens ?? 0,
            itemStyle: {
              color: tierColors[r.effortTier] ?? '#60a5fa',
              borderRadius: [6, 6, 0, 0],
            },
          })),
        },
      ],
    };
  }, [orderedRuns]);

  const bubbleOption: EChartsOption = useMemo(() => {
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        formatter: (p: unknown) => {
          const d = (p as { data?: { labelText?: string; value?: number[]; tok?: number } }).data;
          if (!d?.value) return '';
          return `<strong>${d.labelText ?? ''}</strong><br/>Score: ${d.value[1]}<br/>Model Latency: ${d.value[0]}s<br/>Reasoning Tok: ${(d.tok ?? 0).toLocaleString()}`;
        },
      },
      grid: { left: 48, right: 20, top: 20, bottom: 38 },
      xAxis: {
        type: 'value',
        name: 's',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
      },
      series: [
        {
          type: 'scatter',
          data: orderedRuns
            .filter((r) => r.modelDurationSec !== undefined)
            .map((r) => ({
              value: [r.modelDurationSec ?? 0, scoreMap.get(r.id)?.totalScore ?? 0],
              symbolSize: Math.max(12, Math.min(32, Math.sqrt(r.reasoningTokens ?? 5000) * 0.13)),
              label: { show: true, position: 'top', formatter: `${r.canonicalModelId} (${r.effortTier})`, color: '#cbd5e1', fontSize: 10 },
              labelText: r.label,
              tok: r.reasoningTokens ?? 0,
              itemStyle: { color: '#38bdf8', opacity: 0.8 },
            })),
        },
      ],
    };
  }, [orderedRuns, scoreMap]);

  if (detailQuery.isLoading || !detail) {
    return <div className="panel p-8 text-center text-sm text-slate-400">{t('common.loading')}</div>;
  }

  const taintedRuns = detail.runs.filter((r) => r.purity !== 'clean');
  const openCalibration = () => {
    const initial: Record<string, number> = {};
    for (const s of activeEval?.runScores ?? []) {
      initial[s.runId] = s.totalScore;
    }
    setCalScores(initial);
    setCalOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="panel p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <Link to="/" className="text-xs text-sky-400 hover:underline">← {t('common.back')}</Link>
            <h1 className="mt-1 text-2xl font-bold text-slate-50">{detail.experiment.title}</h1>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-full bg-sky-500/20 px-2.5 py-0.5 font-semibold text-sky-300">{detail.experiment.domain}</span>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-slate-300">{detail.experiment.experimentMode}</span>
              <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-indigo-200">{detail.experiment.judgingMode === 'blind' ? t('common.blind') : t('common.open')}</span>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-slate-300">{detail.experiment.complexity} · {detail.experiment.clarity}</span>
              {detail.experiment.tags.map((tg) => (
                <span key={tg} className="rounded-full bg-slate-800/80 px-2 py-0.5 text-slate-400">#{tg}</span>
              ))}
            </div>
            <p className="mt-3 text-sm text-slate-300">{detail.experiment.taskSummary}</p>
            {sanitizedPreview ? (
              <div className="mt-3 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs text-slate-400">
                {t('detail.sanitizedHiddenPrompt')}
              </div>
            ) : promptQuery.data?.prompt && promptQuery.data.prompt.trim() !== detail.experiment.taskSummary.trim() ? (
              <blockquote className="mt-3 rounded-r-lg border-l-3 border-sky-400 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-100">
                {promptQuery.data.prompt}
              </blockquote>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSanitizedPreview((v) => !v)}
              className={`chip-btn ${sanitizedPreview ? 'chip-btn-active' : ''}`}
            >
              {sanitizedPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {t('detail.sanitizedPreview')}
            </button>
            <a
              href={`/api/export/experiment/${encodeURIComponent(detail.experiment.id)}.html?sanitized=${sanitizedPreview ? 'true' : 'false'}&lang=${i18n.language}`}
              className="chip-btn"
            >
              <Download className="h-3.5 w-3.5" />
              {sanitizedPreview ? t('common.exportSanitized') : t('common.exportFull')}
            </a>
            {detail.experiment.hasSensitiveArtifacts && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(t('detail.purgeConfirm'))) {
                    purgeMutation.mutate();
                  }
                }}
                className="chip-btn border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t('detail.purgeArtifacts')}
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-800 pt-3 text-xs text-slate-400">
          <span>{t('detail.orchestratorMeta')}: <strong className="text-slate-200">{detail.experiment.orchestrator.agent} / {detail.experiment.orchestrator.model}</strong></span>
          <span>{t('detail.judgeMeta')}: <strong className="text-slate-200">{activeEval?.judge.agent} / {activeEval?.judge.model}</strong></span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span>{t('detail.evalSwitcher')}:</span>
            <select
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
              value={activeEval?.id ?? ''}
              onChange={(e) => setSelectedEvalId(e.target.value)}
            >
              {detail.evaluations.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.kind} · {ev.judge.model}{ev.isPrimary ? ' ★' : ''}
                </option>
              ))}
            </select>
            <button type="button" onClick={openCalibration} className="chip-btn chip-btn-active">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {t('detail.calibrateBtn')}
            </button>
          </div>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {toast}
        </div>
      )}

      {/* Purity banner */}
      {taintedRuns.length > 0 && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-amber-300" />
            {t('detail.auditTitle')}
          </div>
          <ul className="mt-1.5 list-disc pl-5 text-amber-100/90">
            {taintedRuns.map((r) => (
              <li key={r.id}>
                <strong>{r.label}</strong> [{r.purity}]: {r.purityNote ?? '—'}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Calibration modal */}
      {calOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="panel w-full max-w-xl p-5">
            <h3 className="text-base font-bold text-slate-50">{t('detail.calibrationTitle')}</h3>
            <div className="mt-4 max-h-72 space-y-2 overflow-y-auto">
              {orderedRuns.map((r) => (
                <label key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-900/70 px-3 py-2 text-xs">
                  <span className="font-medium text-slate-200">{r.label}</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right text-slate-100 tabular-nums"
                    value={calScores[r.id] ?? 0}
                    onChange={(e) => setCalScores((prev) => ({ ...prev, [r.id]: Number(e.target.value) }))}
                  />
                </label>
              ))}
            </div>
            <label className="mt-3 block text-xs text-slate-400">
              {t('detail.calibrationNote')}
              <textarea
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                value={calNote}
                onChange={(e) => setCalNote(e.target.value)}
              />
            </label>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={calSetPrimary} onChange={(e) => setCalSetPrimary(e.target.checked)} />
              {t('detail.setPrimary')}
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setCalOpen(false)} className="chip-btn">{t('common.cancel')}</button>
              <button type="button" onClick={() => calibrateMutation.mutate()} className="chip-btn chip-btn-active">
                {t('detail.saveCalibration')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scoreboard */}
      <div className="panel overflow-hidden">
        <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">{t('detail.scoreboardTitle')}</div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400">
              <tr>
                <th className="px-3 py-2.5">#</th>
                <th className="px-3 py-2.5">{t('overview.colEntity')}</th>
                <th className="px-3 py-2.5 text-right">{t('overview.colAvg')}</th>
                {(detail.rubricDimensions ?? []).map((d) => (
                  <th key={d.id} className="px-2.5 py-2.5 text-right">
                    {isZh ? d.labelZh : d.labelEn}({d.weight})
                  </th>
                ))}
                <th className="px-3 py-2.5 text-right">{t('overview.colReasonTok')}</th>
                <th className="px-3 py-2.5 text-right">{t('overview.colLatency')}</th>
                <th className="px-3 py-2.5">{t('detail.auditTitle')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 tabular-nums">
              {orderedRuns.map((r) => {
                const s = scoreMap.get(r.id);
                return (
                  <tr key={r.id} className="hover:bg-sky-500/5">
                    <td className="px-3 py-2.5 font-bold text-sky-400">#{s?.rank ?? '—'}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-100">
                        {r.canonicalModelId}
                        {r.provider && (
                          <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                            {r.provider}
                          </span>
                        )}
                        <span className="ml-1 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-200">{r.effortTier}</span>{' '}
                        <span className="text-[10px] text-slate-400">{r.harness}</span>
                      </div>
                      <div className="text-[11px] text-slate-400">{s?.subtitle ?? ''}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-bold ${gradeClass(s?.grade ?? 'C')}`}>
                        {s?.totalScore ?? '—'} <small>{s?.grade ?? ''}</small>
                      </span>
                    </td>
                    {(detail.rubricDimensions ?? []).map((d) => (
                      <td key={d.id} className="px-2.5 py-2.5 text-right text-slate-200">
                        {s?.dimensionScores[d.id] ?? '—'}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-right">{r.reasoningTokens?.toLocaleString() ?? '—'}</td>
                    <td className="px-3 py-2.5 text-right">{r.modelDurationSec ? `${r.modelDurationSec}s` : '—'} / {r.wallClockSec ? `${(r.wallClockSec / 60).toFixed(1)}m` : '—'}</td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] ${
                        r.purity === 'clean' ? 'bg-emerald-500/15 text-emerald-300' : r.purity === 'partial-leak' ? 'bg-amber-500/15 text-amber-200' : 'bg-rose-500/15 text-rose-200'
                      }`}>{r.purity}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Dual Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-100">{t('detail.reasonBarTitle')}</h2>
          <EChart option={reasonBarOption} height={270} />
        </div>
        <div className="panel p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-100">{t('detail.bubbleTitle')}</h2>
          <EChart option={bubbleOption} height={270} />
        </div>
      </div>

      {/* Topic Heatmap */}
      {activeEval?.topicHeatmap && activeEval.topicHeatmap.topics.length > 0 && (
        <div className="panel overflow-hidden">
          <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">{t('detail.heatmapTitle')}</div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-slate-900/80 text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-left">Run</th>
                  {activeEval.topicHeatmap.topics.map((tp) => (
                    <th key={tp} className="px-2 py-2 text-center">{tp}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 tabular-nums">
                {orderedRuns.map((r) => {
                  const rowCounts = activeEval.topicHeatmap?.counts[r.id] ?? [];
                  const maxVal = Math.max(1, ...Object.values(activeEval.topicHeatmap?.counts ?? {}).flat());
                  return (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-medium text-slate-200 whitespace-nowrap">{r.label}</td>
                      {activeEval.topicHeatmap!.topics.map((_, idx) => {
                        const val = rowCounts[idx] ?? 0;
                        const alpha = val === 0 ? 0.05 : Math.min(0.85, 0.16 + (val / maxVal) * 0.72);
                        return (
                          <td
                            key={idx}
                            className="px-2 py-2 text-center font-semibold"
                            style={{
                              background: `rgba(56, 189, 248, ${alpha})`,
                              color: val === 0 ? '#64748b' : alpha > 0.55 ? '#0f172a' : '#e2e8f0',
                            }}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Decision Matrix */}
      {activeEval?.decisionMatrix && activeEval.decisionMatrix.length > 0 && (
        <div className="panel overflow-hidden">
          <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">{t('detail.matrixTitle')}</div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-slate-900/80 text-slate-400">
                <tr>
                  <th className="sticky left-0 z-10 min-w-[140px] bg-slate-900 px-3 py-2 text-left">Dimension</th>
                  {orderedRuns.map((r) => (
                    <th key={r.id} className="min-w-[170px] px-3 py-2 text-left">{r.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {activeEval.decisionMatrix.map((row) => (
                  <tr key={row.dimension}>
                    <th className="sticky left-0 bg-slate-900/95 px-3 py-2 text-left font-semibold text-slate-200">{row.dimension}</th>
                    {orderedRuns.map((r) => {
                      const cell = row.cells[r.id];
                      return (
                        <td
                          key={r.id}
                          className={`px-3 py-2 align-top text-slate-300 ${cell?.warn ? 'bg-rose-500/12 text-rose-200' : ''}`}
                        >
                          {cell?.text ?? '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Per-Run Deep Cards */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-slate-100">{t('detail.cardsTitle')}</h2>
        {orderedRuns.map((r) => {
          const s = scoreMap.get(r.id);
          return (
            <article key={r.id} className="panel p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="mr-2 rounded bg-sky-500/20 px-2 py-0.5 text-xs font-bold text-sky-300">#{s?.rank ?? '—'}</span>
                  <span className="text-lg font-bold text-slate-50">{r.canonicalModelId}</span>
                  {r.provider && (
                    <span className="ml-2 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      {r.provider}
                    </span>
                  )}
                  <span className="ml-2 rounded-full bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-200">{r.effortTier}</span>
                  <span className="ml-2 text-xs text-slate-400">{r.harness} · {r.telemetryTier}</span>
                  {s?.subtitle && <div className="mt-1 text-xs text-slate-400">{s.subtitle}</div>}
                </div>
                <div className="text-right">
                  <div className="text-2xl font-extrabold text-slate-50 tabular-nums">
                    {s?.totalScore ?? '—'}<span className="text-xs font-normal text-slate-400">/100</span>
                  </div>
                  <div className="text-xs text-slate-400">{s?.grade ?? ''} {r.commitSha ? `· ${r.commitSha}` : ''}</div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 rounded-lg bg-slate-950/60 px-3 py-2 text-[11px] text-slate-300 tabular-nums">
                <span>
                  {t('detail.metaTime')}:{' '}
                  <strong className="text-slate-100">
                    {r.wallClockSec !== undefined ? `${(r.wallClockSec / 60).toFixed(1)}m` : '—'}
                  </strong>
                  {r.modelDurationSec !== undefined ? ` (${t('detail.metaInfer')} ${r.modelDurationSec}s)` : ''}
                </span>
                <span>
                  {t('detail.metaReasonTok')}:{' '}
                  <strong className="text-slate-100">
                    {r.reasoningTokens !== undefined ? r.reasoningTokens.toLocaleString() : '—'}
                  </strong>
                </span>
                <span>
                  {t('detail.metaTurnsTools')}:{' '}
                  <strong className="text-slate-100">
                    {r.turnCount ?? '—'} / {r.toolCallCount ?? '—'}
                  </strong>
                  {r.toolErrorCount !== undefined ? ` (${t('detail.metaErrors')} ${r.toolErrorCount})` : ''}
                </span>
                <span>
                  {t('detail.metaChanges')}:{' '}
                  <strong className="text-slate-100">
                    {r.filesChanged !== undefined ? `${r.filesChanged}` : '—'}
                  </strong>
                  {r.additions !== undefined || r.deletions !== undefined
                    ? ` (+${r.additions ?? 0}/-${r.deletions ?? 0})`
                    : ''}
                </span>
              </div>

              {r.hardChecks && (
                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                  {(
                    [
                      ['detail.hardBuild', r.hardChecks.buildPass],
                      ['detail.hardTests', r.hardChecks.testsPass],
                      ['detail.hardLint', r.hardChecks.lintPass],
                      ['detail.hardTypes', r.hardChecks.typecheckPass],
                      ['detail.hardRules', r.hardChecks.rulesCompliant],
                    ] as const
                  )
                    .filter(([, val]) => typeof val === 'boolean')
                    .map(([labelKey, val]) => (
                      <span
                        key={labelKey}
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          val ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {t(labelKey)}: {val ? 'PASS' : 'FAIL'}
                      </span>
                    ))}
                </div>
              )}

              <div className="mt-4 grid gap-5 lg:grid-cols-[260px_1fr]">
                <div className="space-y-2">
                  {(detail.rubricDimensions ?? []).map((dim) => {
                    const val = s?.dimensionScores[dim.id] ?? 0;
                    const pct = dim.weight > 0 ? Math.min(100, (val / dim.weight) * 100) : 0;
                    return (
                      <div key={dim.id} className="grid grid-cols-[96px_1fr_44px] items-center gap-2 text-xs">
                        <span className="truncate text-slate-400">{isZh ? dim.labelZh : dim.labelEn}</span>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                          <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-indigo-400" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-right font-semibold tabular-nums">{val}/{dim.weight}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <h4 className="mb-1.5 text-xs font-semibold text-emerald-300">{t('detail.pros')}</h4>
                    <ul className="list-disc space-y-1 pl-4 text-xs text-slate-300">
                      {(s?.pros ?? []).map((p, idx) => <li key={idx}>{p}</li>)}
                    </ul>
                  </div>
                  <div>
                    <h4 className="mb-1.5 text-xs font-semibold text-rose-300">{t('detail.cons')}</h4>
                    <ul className="list-disc space-y-1 pl-4 text-xs text-slate-300">
                      {(s?.cons ?? []).map((c, idx) => <li key={idx}>{c}</li>)}
                    </ul>
                  </div>
                </div>
              </div>

              {!sanitizedPreview && r.artifactFlags.hasDiffPatch && (
                <OptionalDiffBlock experimentId={detail.experiment.id} runKey={r.id} label={t('detail.diffPatch')} />
              )}
            </article>
          );
        })}
      </div>

      {/* Thinking Explorer */}
      <div className="panel p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-100">{t('detail.thinkingExplorer')}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('detail.searchPlaceholder')}
              className="w-60 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={() => setCompareMode((v) => !v)}
              className={`chip-btn ${compareMode ? 'chip-btn-active' : ''}`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              {t('detail.compareMode')}
            </button>
          </div>
        </div>

        {sanitizedPreview ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-8 text-center text-xs text-slate-400">
            {t('detail.sanitizedHiddenThinking')}
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-3 text-xs">
              <select
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
                value={activeLeft}
                onChange={(e) => setLeftRunKey(e.target.value)}
              >
                {orderedRuns.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </select>
              {compareMode && (
                <select
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
                  value={activeRight}
                  onChange={(e) => setRightRunKey(e.target.value)}
                >
                  {orderedRuns.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              )}
            </div>
            <div className={`grid gap-4 ${compareMode ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
              <ThinkingPane
                experimentId={detail.experiment.id}
                runKey={activeLeft}
                runLabel={orderedRuns.find((r) => r.id === activeLeft)?.label ?? activeLeft}
                search={search}
                hasThinking={Boolean(orderedRuns.find((r) => r.id === activeLeft)?.artifactFlags.hasThinking)}
                noThinkingHint={t('detail.noThinkingHint')}
                turnLabel={t('detail.turnLabel')}
              />
              {compareMode && (
                <ThinkingPane
                  experimentId={detail.experiment.id}
                  runKey={activeRight}
                  runLabel={orderedRuns.find((r) => r.id === activeRight)?.label ?? activeRight}
                  search={search}
                  hasThinking={Boolean(orderedRuns.find((r) => r.id === activeRight)?.artifactFlags.hasThinking)}
                  noThinkingHint={t('detail.noThinkingHint')}
                  turnLabel={t('detail.turnLabel')}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
