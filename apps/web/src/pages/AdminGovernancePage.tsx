import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RefreshCw, Upload } from 'lucide-react';
import { apiJson, type DriftDetectionSettings, type HarnessCapItem } from '../lib/api.js';

interface SettingsData {
  domainGovernanceMode: 'strict' | 'review' | 'auto';
  acceptDiffPatch: boolean;
  acceptThinkingTrace: boolean;
  defaultPurityFilter: string[];
  driftDetection: DriftDetectionSettings;
}

type SettingsPatch = Partial<Omit<SettingsData, 'driftDetection'>> & {
  driftDetection?: Partial<DriftDetectionSettings>;
};

interface ProposalItem {
  id: string;
  proposedDomain: string;
  fallbackDomain: string;
  reason: string | null;
  experimentId: string;
  status: string;
}

interface AliasItem {
  id: string;
  pattern: string;
  canonicalModelId: string;
  family: string | null;
}

interface PricingItem {
  canonicalModelId: string;
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M: number;
  reasoningPer1M: number;
  currency: string;
}

export function AdminGovernancePage() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';
  const qc = useQueryClient();

  const [metricsOnly, setMetricsOnly] = useState(false);
  const [includeDiff, setIncludeDiff] = useState(false);
  const [includeThinking, setIncludeThinking] = useState(true);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [newPattern, setNewPattern] = useState('');
  const [newCanonical, setNewCanonical] = useState('');
  const [priceModel, setPriceModel] = useState('');
  const [priceIn, setPriceIn] = useState('0');
  const [priceOut, setPriceOut] = useState('0');
  const [priceReason, setPriceReason] = useState('0');
  const [driftDays, setDriftDays] = useState('30');
  const [driftMinSamples, setDriftMinSamples] = useState('3');
  const [driftWarnDrop, setDriftWarnDrop] = useState('3');
  const [driftCritDrop, setDriftCritDrop] = useState('5');
  const [driftFailSpike, setDriftFailSpike] = useState('15');
  const [driftSavedMsg, setDriftSavedMsg] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiJson<SettingsData>('/api/settings'),
  });

  useEffect(() => {
    const dd = settingsQuery.data?.driftDetection;
    if (!dd) return;
    setDriftDays(String(dd.defaultRecentDays));
    setDriftMinSamples(String(dd.minSamples));
    setDriftWarnDrop(String(dd.warningMarginDrop));
    setDriftCritDrop(String(dd.criticalMarginDrop));
    setDriftFailSpike(String(dd.failRateSpikePp));
  }, [settingsQuery.data?.driftDetection]);
  const proposalsQuery = useQuery({
    queryKey: ['proposals'],
    queryFn: () => apiJson<ProposalItem[]>('/api/taxonomy/proposals?status=pending'),
  });
  const aliasesQuery = useQuery({
    queryKey: ['aliases'],
    queryFn: () => apiJson<AliasItem[]>('/api/aliases'),
  });
  const pricingQuery = useQuery({
    queryKey: ['pricing'],
    queryFn: () => apiJson<PricingItem[]>('/api/pricing'),
  });
  const harnessesQuery = useQuery({
    queryKey: ['harnesses'],
    queryFn: () => apiJson<HarnessCapItem[]>('/api/harnesses'),
  });

  const updateSettings = useMutation({
    mutationFn: (patch: SettingsPatch) =>
      apiJson<SettingsData>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settings'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
      void qc.invalidateQueries({ queryKey: ['profile-detail'] });
    },
  });

  const saveDriftSettings = () => {
    setDriftSavedMsg(false);
    updateSettings.mutate(
      {
        driftDetection: {
          defaultRecentDays: Math.max(1, Math.min(365, Math.round(Number(driftDays) || 30))),
          minSamples: Math.max(1, Math.min(50, Math.round(Number(driftMinSamples) || 3))),
          warningMarginDrop: Math.max(0.1, Math.min(50, Number(driftWarnDrop) || 3)),
          criticalMarginDrop: Math.max(0.1, Math.min(50, Number(driftCritDrop) || 5)),
          failRateSpikePp: Math.max(1, Math.min(100, Number(driftFailSpike) || 15)),
        },
      },
      {
        onSuccess: () => setDriftSavedMsg(true),
      },
    );
  };

  const resolveProposal = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve-new' | 'merge-alias' | 'demote-tag' | 'reject' }) =>
      apiJson(`/api/taxonomy/proposals/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['proposals'] });
      void qc.invalidateQueries({ queryKey: ['domain-summary'] });
      void qc.invalidateQueries({ queryKey: ['domains'] });
    },
  });

  const addAlias = useMutation({
    mutationFn: () =>
      apiJson('/api/aliases', {
        method: 'POST',
        body: JSON.stringify({ pattern: newPattern, canonicalModelId: newCanonical }),
      }),
    onSuccess: () => {
      setNewPattern('');
      setNewCanonical('');
      void qc.invalidateQueries({ queryKey: ['aliases'] });
    },
  });

  const deleteAlias = useMutation({
    mutationFn: (id: string) => apiJson(`/api/aliases/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['aliases'] }),
  });

  const recompute = useMutation({
    mutationFn: () => apiJson('/api/aliases/recompute', { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['overview'] }),
  });

  const savePricing = useMutation({
    mutationFn: () =>
      apiJson(`/api/pricing/${encodeURIComponent(priceModel.trim())}`, {
        method: 'PUT',
        body: JSON.stringify({
          inputPer1M: Number(priceIn) || 0,
          outputPer1M: Number(priceOut) || 0,
          cacheReadPer1M: 0,
          reasoningPer1M: Number(priceReason) || 0,
          currency: 'USD',
        }),
      }),
    onSuccess: () => {
      setPriceModel('');
      setPriceIn('0');
      setPriceOut('0');
      setPriceReason('0');
      void qc.invalidateQueries({ queryKey: ['pricing'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  const deletePricing = useMutation({
    mutationFn: (modelId: string) =>
      apiJson(`/api/pricing/${encodeURIComponent(modelId)}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pricing'] }),
  });

  const handleFileUpload = async (file: File) => {
    setImportMsg(null);
    setImportErr(null);
    try {
      const content = await file.text();
      let res: { experimentId: string; runCount: number };
      if (file.name.toLowerCase().endsWith('.html')) {
        res = await apiJson('/api/ingest/legacy-html', {
          method: 'POST',
          body: JSON.stringify({
            html: content,
            metricsOnly,
            includeDiffPatch: includeDiff,
            includeThinking,
          }),
        });
      } else {
        const parsed = JSON.parse(content) as Record<string, unknown>;
        parsed.uploadPolicy = {
          metricsOnly,
          includeDiffPatch: includeDiff,
          includeThinking,
        };
        res = await apiJson('/api/ingest', {
          method: 'POST',
          body: JSON.stringify(parsed),
        });
      }
      setImportMsg(t('admin.importSuccess', { id: res.experimentId, runs: res.runCount }));
      void qc.invalidateQueries({ queryKey: ['domain-summary'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
      void qc.invalidateQueries({ queryKey: ['experiments'] });
      void qc.invalidateQueries({ queryKey: ['proposals'] });
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-50">{t('admin.title')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('admin.subtitle')}</p>
      </div>

      {/* Upload card */}
      <div className="panel p-5">
        <h2 className="text-sm font-semibold text-slate-100">{t('admin.importTitle')}</h2>
        <p className="mt-1 text-xs text-slate-400">{t('admin.importDesc')}</p>
        <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-300">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={metricsOnly} onChange={(e) => setMetricsOnly(e.target.checked)} />
            {t('admin.optMetricsOnly')}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" disabled={metricsOnly} checked={includeDiff} onChange={(e) => setIncludeDiff(e.target.checked)} />
            {t('admin.optIncludeDiff')}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" disabled={metricsOnly} checked={includeThinking} onChange={(e) => setIncludeThinking(e.target.checked)} />
            {t('admin.optIncludeThinking')}
          </label>
        </div>
        <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25">
          <Upload className="h-4 w-4" />
          {t('admin.chooseFile')}
          <input
            type="file"
            accept=".json,.html"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f);
              e.target.value = '';
            }}
          />
        </label>
        {importMsg && <div className="mt-3 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{importMsg}</div>}
        {importErr && <div className="mt-3 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{importErr}</div>}
      </div>

      {/* Governance & Policy */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-5">
          <h2 className="text-sm font-semibold text-slate-100">{t('admin.governanceTitle')}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">{t('admin.govMode')}:</span>
            <select
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              value={settingsQuery.data?.domainGovernanceMode ?? 'review'}
              onChange={(e) =>
                updateSettings.mutate({ domainGovernanceMode: e.target.value as SettingsData['domainGovernanceMode'] })
              }
            >
              <option value="strict">{t('admin.govStrict')}</option>
              <option value="review">{t('admin.govReview')}</option>
              <option value="auto">{t('admin.govAuto')}</option>
            </select>
          </div>
          <div className="mt-4 space-y-2">
            {(proposalsQuery.data ?? []).length === 0 ? (
              <div className="text-xs text-slate-400">{t('admin.noProposals')}</div>
            ) : (
              (proposalsQuery.data ?? []).map((p) => (
                <div key={p.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs">
                  <div className="font-semibold text-slate-100">
                    {p.proposedDomain} <span className="font-normal text-slate-400">← {p.fallbackDomain}</span>
                  </div>
                  {p.reason && <div className="mt-1 text-slate-400">{p.reason}</div>}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => resolveProposal.mutate({ id: p.id, action: 'approve-new' })} className="chip-btn chip-btn-active">{t('admin.approveNew')}</button>
                    <button type="button" onClick={() => resolveProposal.mutate({ id: p.id, action: 'demote-tag' })} className="chip-btn">{t('admin.demoteTag')}</button>
                    <button type="button" onClick={() => resolveProposal.mutate({ id: p.id, action: 'merge-alias' })} className="chip-btn">{t('admin.mergeAlias')}</button>
                    <button type="button" onClick={() => resolveProposal.mutate({ id: p.id, action: 'reject' })} className="chip-btn border-rose-500/30 text-rose-300">{t('admin.reject')}</button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel p-5">
          <h2 className="text-sm font-semibold text-slate-100">{t('admin.policyTitle')}</h2>
          <div className="mt-4 space-y-3 text-xs text-slate-200">
            <label className="flex items-center justify-between rounded-lg bg-slate-900/70 px-3 py-2.5">
              <span>{t('admin.acceptThinkingTrace')}</span>
              <input
                type="checkbox"
                checked={settingsQuery.data?.acceptThinkingTrace ?? true}
                onChange={(e) => updateSettings.mutate({ acceptThinkingTrace: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between rounded-lg bg-slate-900/70 px-3 py-2.5">
              <span>{t('admin.acceptDiffPatch')}</span>
              <input
                type="checkbox"
                checked={settingsQuery.data?.acceptDiffPatch ?? true}
                onChange={(e) => updateSettings.mutate({ acceptDiffPatch: e.target.checked })}
              />
            </label>
          </div>

          <h3 className="mt-5 text-sm font-semibold text-slate-100">{t('admin.pricingTitle')}</h3>
          <p className="mt-0.5 text-xs text-slate-400">{t('admin.pricingDesc')}</p>
          <div className="mt-2.5 flex flex-wrap items-end gap-2">
            <label className="text-[10px] text-slate-400">
              Model
              <input
                type="text"
                value={priceModel}
                onChange={(e) => setPriceModel(e.target.value)}
                placeholder={t('admin.priceModelPlaceholder')}
                className="mt-0.5 block w-36 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              {t('admin.priceInPlaceholder')}
              <input
                type="number"
                min={0}
                step={0.01}
                value={priceIn}
                onChange={(e) => setPriceIn(e.target.value)}
                aria-label={t('admin.priceInPlaceholder')}
                className="mt-0.5 block w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 tabular-nums"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              {t('admin.priceOutPlaceholder')}
              <input
                type="number"
                min={0}
                step={0.01}
                value={priceOut}
                onChange={(e) => setPriceOut(e.target.value)}
                aria-label={t('admin.priceOutPlaceholder')}
                className="mt-0.5 block w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 tabular-nums"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              {t('admin.priceReasonPlaceholder')}
              <input
                type="number"
                min={0}
                step={0.01}
                value={priceReason}
                onChange={(e) => setPriceReason(e.target.value)}
                aria-label={t('admin.priceReasonPlaceholder')}
                className="mt-0.5 block w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 tabular-nums"
              />
            </label>
            <button
              type="button"
              disabled={!priceModel.trim()}
              onClick={() => savePricing.mutate()}
              className="chip-btn chip-btn-active"
            >
              {t('admin.savePricing')}
            </button>
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="text-slate-400">
                <tr>
                  <th className="py-1.5">Model</th>
                  <th className="py-1.5 text-right">In</th>
                  <th className="py-1.5 text-right">Out</th>
                  <th className="py-1.5 text-right">Reason</th>
                  <th className="py-1.5 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {(pricingQuery.data ?? []).map((p) => (
                  <tr key={p.canonicalModelId}>
                    <td className="py-1.5 font-medium text-slate-200">{p.canonicalModelId}</td>
                    <td className="py-1.5 text-right">${p.inputPer1M}</td>
                    <td className="py-1.5 text-right">${p.outputPer1M}</td>
                    <td className="py-1.5 text-right">${p.reasoningPer1M}</td>
                    <td className="py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setPriceModel(p.canonicalModelId);
                          setPriceIn(String(p.inputPer1M));
                          setPriceOut(String(p.outputPer1M));
                          setPriceReason(String(p.reasoningPer1M));
                        }}
                        className="mr-2 text-sky-300 hover:underline"
                      >
                        {t('admin.editPricing')}
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePricing.mutate(p.canonicalModelId)}
                        className="text-slate-500 hover:text-rose-300"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Drift Detection Settings */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">{t('admin.driftSettingsTitle')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t('admin.driftSettingsDesc')}</p>
          </div>
          <button
            type="button"
            disabled={updateSettings.isPending}
            onClick={saveDriftSettings}
            className="chip-btn chip-btn-active"
          >
            {t('admin.driftSaveBtn')}
          </button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <label className="text-slate-400">
            {t('admin.driftDefaultRecentDays')}
            <input
              type="number"
              min={1}
              max={365}
              value={driftDays}
              onChange={(e) => setDriftDays(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 tabular-nums"
            />
          </label>
          <label className="text-slate-400">
            {t('admin.driftMinSamples')}
            <input
              type="number"
              min={1}
              max={50}
              value={driftMinSamples}
              onChange={(e) => setDriftMinSamples(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 tabular-nums"
            />
          </label>
          <label className="text-slate-400">
            {t('admin.driftWarningMarginDrop')}
            <input
              type="number"
              min={0.1}
              max={50}
              step={0.5}
              value={driftWarnDrop}
              onChange={(e) => setDriftWarnDrop(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 tabular-nums"
            />
          </label>
          <label className="text-slate-400">
            {t('admin.driftCriticalMarginDrop')}
            <input
              type="number"
              min={0.1}
              max={50}
              step={0.5}
              value={driftCritDrop}
              onChange={(e) => setDriftCritDrop(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 tabular-nums"
            />
          </label>
          <label className="text-slate-400">
            {t('admin.driftFailRateSpikePp')}
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              value={driftFailSpike}
              onChange={(e) => setDriftFailSpike(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 tabular-nums"
            />
          </label>
        </div>
        {driftSavedMsg && (
          <div className="mt-3 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
            {t('admin.driftSavedOk')}
          </div>
        )}
      </div>

      {/* Model Alias Registry */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">{t('admin.aliasesTitle')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t('admin.aliasesDesc')}</p>
          </div>
          <button type="button" onClick={() => recompute.mutate()} className="chip-btn">
            <RefreshCw className="h-3.5 w-3.5" />
            {t('admin.recomputeBtn')}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="text"
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            placeholder={t('admin.patternPlaceholder')}
            className="w-60 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          />
          <input
            type="text"
            value={newCanonical}
            onChange={(e) => setNewCanonical(e.target.value)}
            placeholder={t('admin.canonicalPlaceholder')}
            className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          />
          <button
            type="button"
            disabled={!newPattern || !newCanonical}
            onClick={() => addAlias.mutate()}
            className="chip-btn chip-btn-active"
          >
            {t('admin.addAlias')}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(aliasesQuery.data ?? []).map((a) => (
            <span key={a.id} className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs">
              <code className="text-slate-300">{a.pattern}</code>
              <span className="text-slate-500">→</span>
              <strong className="text-sky-300">{a.canonicalModelId}</strong>
              <button type="button" onClick={() => deleteAlias.mutate(a.id)} className="text-slate-500 hover:text-rose-300">×</button>
            </span>
          ))}
        </div>
      </div>

      {/* Harness Capability Matrix */}
      <div className="panel overflow-hidden">
        <div className="border-b border-slate-800 px-5 py-3 text-sm font-semibold text-slate-100">{t('admin.matrixTitle')}</div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Harness</th>
                <th className="px-3 py-2.5">Max Tier</th>
                <th className="px-3 py-2.5">Thinking</th>
                <th className="px-3 py-2.5">Reasoning Tok</th>
                <th className="px-3 py-2.5">Latency</th>
                <th className="px-3 py-2.5">Cost</th>
                <th className="px-4 py-2.5">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {(harnessesQuery.data ?? []).map((h) => (
                <tr key={h.id}>
                  <td className="px-4 py-2.5 font-semibold text-slate-100">{h.name}</td>
                  <td className="px-3 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      h.maxTelemetryTier === 'L3' ? 'bg-emerald-500/20 text-emerald-300' : h.maxTelemetryTier === 'L2' ? 'bg-sky-500/20 text-sky-300' : 'bg-slate-800 text-slate-300'
                    }`}>{h.maxTelemetryTier}</span>
                  </td>
                  <td className="px-3 py-2.5">{h.supportsThinkingText}</td>
                  <td className="px-3 py-2.5">{h.supportsReasoningTokens}</td>
                  <td className="px-3 py-2.5">{h.supportsModelDuration}</td>
                  <td className="px-3 py-2.5">{h.supportsCost}</td>
                  <td className="px-4 py-2.5 text-slate-400">{isZh ? h.notesZh : h.notesEn}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
