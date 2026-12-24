import type { ExperimentDetail } from '../types/bundle.js';
import type { LeaderboardEntry, RecommendationSpotlight } from '../stats/aggregation.js';

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(value: number | null | undefined, suffix = ''): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('en-US')}${suffix}`;
}

export interface ExperimentExportOptions {
  sanitized?: boolean;
  lang?: 'zh-CN' | 'en';
}

export function renderExperimentHtml(
  detail: ExperimentDetail,
  options: ExperimentExportOptions = {},
): string {
  const sanitized = options.sanitized ?? true;
  const isZh = (options.lang ?? 'zh-CN') === 'zh-CN';
  const primaryEval =
    detail.evaluations.find((e) => e.isPrimary) ?? detail.evaluations[0];
  const scoreMap = new Map(primaryEval?.runScores.map((s) => [s.runId, s]) ?? []);
  const orderedRuns = [...detail.runs].sort(
    (a, b) => (scoreMap.get(a.id)?.rank ?? 999) - (scoreMap.get(b.id)?.rank ?? 999),
  );

  const labels = isZh
    ? {
        rank: '排名',
        run: '模型 / 思考强度',
        score: '总分',
        purity: '纯净度',
        reasonTok: '思考量',
        latency: '耗时',
        turns: '轮次 / 工具',
        changes: '改动',
        pros: '亮点',
        cons: '不足',
        prompt: '需求原文',
        matrix: '技术方案决策矩阵',
        sanitizedBadge: '脱敏导出（已剥离原文/思考/Diff）',
        fullBadge: '完整导出',
      }
    : {
        rank: 'Rank',
        run: 'Model / Effort',
        score: 'Score',
        purity: 'Purity',
        reasonTok: 'Reasoning Tok',
        latency: 'Latency',
        turns: 'Turns / Tools',
        changes: 'Changes',
        pros: 'Strengths',
        cons: 'Weaknesses',
        prompt: 'Task Prompt',
        matrix: 'Decision Matrix',
        sanitizedBadge: 'Sanitized Export (raw prompt/thinking/diff stripped)',
        fullBadge: 'Full Export',
      };

  const rowsHtml = orderedRuns
    .map((r) => {
      const s = scoreMap.get(r.id);
      return `<tr>
        <td>#${s?.rank ?? '—'}</td>
        <td><strong>${esc(r.canonicalModelId)}</strong>${r.provider ? ` <small class="muted">[${esc(r.provider)}]</small>` : ''} <span class="badge">${esc(r.effortTier)}</span> <small class="muted">${esc(r.harness)}</small><div class="sub">${esc(s?.subtitle ?? '')}</div></td>
        <td><strong>${s?.totalScore ?? '—'}</strong> <span class="badge">${esc(s?.grade ?? '')}</span></td>
        <td>${esc(r.purity)}</td>
        <td>${fmtNum(r.reasoningTokens)}</td>
        <td>${r.wallClockSec ? `${(r.wallClockSec / 60).toFixed(1)}m` : '—'} / ${r.modelDurationSec ? `${r.modelDurationSec.toFixed(0)}s` : '—'}</td>
        <td>${fmtNum(r.turnCount)} / ${fmtNum(r.toolCallCount)}</td>
        <td>${r.filesChanged ?? '—'}f (+${r.additions ?? 0}/-${r.deletions ?? 0})</td>
      </tr>`;
    })
    .join('\n');

  const cardsHtml = orderedRuns
    .map((r) => {
      const s = scoreMap.get(r.id);
      const dims = Object.entries(s?.dimensionScores ?? {})
        .map(([k, v]) => `<div class="dim"><span>${esc(k)}</span><strong>${v}</strong></div>`)
        .join('');
      const pros = (s?.pros ?? []).map((p) => `<li>${esc(p)}</li>`).join('');
      const cons = (s?.cons ?? []).map((c) => `<li>${esc(c)}</li>`).join('');
      const diffBlock =
        !sanitized && detail.diffPatches?.[r.id]
          ? `<details><summary>Git Diff</summary><pre>${esc(detail.diffPatches[r.id])}</pre></details>`
          : '';
      return `<article class="card">
        <div class="card-head">
          <div><span class="rank">#${s?.rank ?? '—'}</span> <strong>${esc(r.canonicalModelId)}</strong>${r.provider ? ` <small class="muted">[${esc(r.provider)}]</small>` : ''} <span class="badge">${esc(r.effortTier)}</span> <small class="muted">${esc(r.harness)}</small></div>
          <div class="score">${s?.totalScore ?? '—'}<span>/100 · ${esc(s?.grade ?? '')}</span></div>
        </div>
        <div class="dims">${dims}</div>
        <div class="grid2">
          <div><h4 class="ok">${labels.pros}</h4><ul>${pros || '<li>—</li>'}</ul></div>
          <div><h4 class="warn">${labels.cons}</h4><ul>${cons || '<li>—</li>'}</ul></div>
        </div>
        ${diffBlock}
      </article>`;
    })
    .join('\n');

  const matrixHtml =
    primaryEval?.decisionMatrix && primaryEval.decisionMatrix.length > 0
      ? `<section><h2>${labels.matrix}</h2><div class="table-wrap"><table><thead><tr><th>Dimension</th>${orderedRuns.map((r) => `<th>${esc(r.label)}</th>`).join('')}</tr></thead><tbody>${primaryEval.decisionMatrix
          .map(
            (row) =>
              `<tr><th>${esc(row.dimension)}</th>${orderedRuns
                .map((r) => {
                  const cell = row.cells[r.id];
                  return `<td class="${cell?.warn ? 'cell-warn' : ''}">${esc(cell?.text ?? '—')}</td>`;
                })
                .join('')}</tr>`,
          )
          .join('')}</tbody></table></div></section>`
      : '';

  const promptBlock =
    !sanitized && detail.rawPrompt
      ? `<blockquote class="prompt"><strong>${labels.prompt}:</strong> ${esc(detail.rawPrompt)}</blockquote>`
      : '';

  const thinkingNotice =
    !sanitized && detail.thinkingTraces && Object.keys(detail.thinkingTraces).length > 0
      ? `<section><h2>Thinking Traces</h2>${orderedRuns
          .map((r) => {
            const turns = detail.thinkingTraces?.[r.id] ?? [];
            if (turns.length === 0) return '';
            const items = turns
              .filter((t) => t.think.trim().length > 0)
              .map(
                (t) =>
                  `<details><summary>Turn ${t.turn} · ${t.reasonTok ?? 0} tok · ${t.durMs ?? 0}ms</summary><pre>${esc(t.think)}</pre></details>`,
              )
              .join('');
            return `<article class="card"><h3>${esc(r.label)} (${turns.length} turns)</h3>${items}</article>`;
          })
          .join('')}</section>`
      : '';

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(detail.experiment.title)} — LLM Eval Hub</title>
<style>
  body{margin:0;background:#0b1120;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;line-height:1.6}
  .wrap{max-width:1280px;margin:0 auto;padding:28px 20px 60px}
  .hero{background:#111827;border:1px solid rgba(148,163,184,.2);border-radius:14px;padding:22px;margin-bottom:20px}
  h1{margin:0 0 8px;font-size:24px}h2{font-size:18px;margin:28px 0 12px}
  .muted{color:#94a3b8}.sub{font-size:12px;color:#94a3b8}
  .badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;background:rgba(56,189,248,.16);color:#7dd3fc;margin-left:4px}
  .prompt{margin:14px 0 0;padding:12px 14px;border-left:3px solid #38bdf8;background:rgba(56,189,248,.08);border-radius:0 8px 8px 0}
  .table-wrap{overflow-x:auto;border:1px solid rgba(148,163,184,.2);border-radius:12px;background:#111827}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{padding:9px 10px;border-bottom:1px solid rgba(148,163,184,.14);text-align:left;vertical-align:top}
  th{background:#1e293b;color:#cbd5e1;white-space:nowrap}
  .cell-warn{background:rgba(251,113,133,.12);color:#fecdd3}
  .card{background:#111827;border:1px solid rgba(148,163,184,.2);border-radius:12px;padding:16px;margin-bottom:14px}
  .card-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px}
  .rank{font-weight:700;color:#38bdf8;margin-right:6px}.score{font-size:22px;font-weight:700}.score span{font-size:12px;color:#94a3b8;margin-left:4px}
  .dims{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}.dim{background:#0f172a;border:1px solid rgba(148,163,184,.16);border-radius:8px;padding:4px 10px;font-size:12px}.dim span{color:#94a3b8;margin-right:6px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:760px){.grid2{grid-template-columns:1fr}}
  .ok{color:#34d399;margin:0 0 6px}.warn{color:#fb7185;margin:0 0 6px}
  pre{background:#090e1a;border:1px solid rgba(148,163,184,.16);padding:12px;border-radius:8px;overflow-x:auto;font-size:12px;white-space:pre-wrap}
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <h1>${esc(detail.experiment.title)}</h1>
    <div class="muted">${esc(detail.experiment.domain)} · ${esc(detail.experiment.experimentMode)} · ${esc(detail.experiment.judgingMode)} · ${esc(detail.experiment.createdAt)} · <span class="badge">${sanitized ? labels.sanitizedBadge : labels.fullBadge}</span></div>
    <p>${esc(detail.experiment.taskSummary)}</p>
    ${promptBlock}
  </header>
  <section><div class="table-wrap"><table><thead><tr><th>${labels.rank}</th><th>${labels.run}</th><th>${labels.score}</th><th>${labels.purity}</th><th>${labels.reasonTok}</th><th>${labels.latency}</th><th>${labels.turns}</th><th>${labels.changes}</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></section>
  ${matrixHtml}
  <section><h2>Runs</h2>${cardsHtml}</section>
  ${thinkingNotice}
</div>
</body>
</html>`;
}

export interface SummaryExportInput {
  domain: string;
  sliceMode: string;
  mergeProviders?: boolean;
  experimentCount: number;
  runCount: number;
  leaderboard: LeaderboardEntry[];
  recommendations: RecommendationSpotlight;
  filtersSummary?: string;
  driftSummary?: {
    degradedCount: number;
    watchCount: number;
    recentWindow: { from: string; to: string };
  };
  driftByEntityKey?: Record<string, { status: string; deltaRelativeMargin: number | null }>;
}

export function renderSummaryHtml(
  summary: SummaryExportInput,
  options: { lang?: 'zh-CN' | 'en' } = {},
): string {
  const isZh = (options.lang ?? 'zh-CN') === 'zh-CN';
  const title = isZh
    ? `LLM Eval Hub 汇总报告 — ${summary.domain}`
    : `LLM Eval Hub Summary Report — ${summary.domain}`;
  const providerModeLabel = summary.mergeProviders
    ? isZh
      ? '供应商已合并'
      : 'providers merged'
    : isZh
      ? '按供应商区分'
      : 'providers separated';

  const driftHeader = summary.driftSummary ? `<th>${isZh ? '近期趋势' : 'Trend'}</th>` : '';
  const rows = summary.leaderboard
    .map(
      (e, idx) => {
        const d = summary.driftByEntityKey?.[e.entityKey];
        const driftCell = summary.driftSummary
          ? `<td>${d ? `${esc(d.status)}${d.deltaRelativeMargin !== null ? ` (${d.deltaRelativeMargin >= 0 ? '+' : ''}${d.deltaRelativeMargin})` : ''}` : '—'}</td>`
          : '';
        return `<tr>
      <td>#${idx + 1}</td>
      <td><strong>${esc(e.displayLabel)}</strong>${e.providers.length > 1 ? ` <small class="muted">(${e.providers.length} providers)</small>` : ''}</td>
      <td><strong>${e.elo}</strong> <small class="muted">[${e.eloLow}, ${e.eloHigh}]</small></td>
      <td>${e.winRate}%</td>
      <td>${e.avgScore}</td>
      <td>${e.minScore} / ${e.p10Score}</td>
      <td>${e.failRate}%</td>
      <td>${e.hardCheckPassRate !== null ? `${e.hardCheckPassRate}%` : '—'}</td>
      <td>${fmtNum(e.avgModelDurationSec, 's')}</td>
      <td>${fmtNum(e.avgReasoningTokens)}</td>
      <td>${e.avgCostUsd !== null ? `$${e.avgCostUsd}${e.costIsEstimated ? ' ~est' : ''}` : '—'}</td>
      <td>n=${e.sampleCount} (${e.confidenceLevel})</td>
      ${driftCell}
    </tr>`;
      },
    )
    .join('\n');

  const driftBanner =
    summary.driftSummary && (summary.driftSummary.degradedCount > 0 || summary.driftSummary.watchCount > 0)
      ? `<div class="muted" style="margin-top:8px;color:#fbbf24">${isZh ? `退化监控（${summary.driftSummary.recentWindow.from.slice(0, 10)} ~ ${summary.driftSummary.recentWindow.to.slice(0, 10)}）：疑似降智 ${summary.driftSummary.degradedCount} 项 · 观察波动 ${summary.driftSummary.watchCount} 项` : `Drift monitor (${summary.driftSummary.recentWindow.from.slice(0, 10)} ~ ${summary.driftSummary.recentWindow.to.slice(0, 10)}): ${summary.driftSummary.degradedCount} degraded · ${summary.driftSummary.watchCount} watch`}</div>`
      : '';

  const spotlight = (label: string, entry: LeaderboardEntry | null) =>
    `<div class="kpi"><div class="muted">${esc(label)}</div><div class="kpi-val">${esc(entry?.displayLabel ?? '—')}</div><div class="sub">${entry ? `Elo ${entry.elo} · ${entry.avgScore} pts` : ''}</div></div>`;

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(title)}</title>
<style>
  body{margin:0;background:#0b1120;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;line-height:1.6}
  .wrap{max-width:1280px;margin:0 auto;padding:28px 20px 60px}
  .hero{background:#111827;border:1px solid rgba(148,163,184,.2);border-radius:14px;padding:22px;margin-bottom:20px}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:16px}
  .kpi{background:#0f172a;border:1px solid rgba(148,163,184,.16);border-radius:10px;padding:12px 14px}
  .kpi-val{font-size:17px;font-weight:700;margin-top:4px}.muted{color:#94a3b8;font-size:12px}.sub{font-size:12px;color:#7dd3fc}
  .table-wrap{overflow-x:auto;border:1px solid rgba(148,163,184,.2);border-radius:12px;background:#111827}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{padding:10px;border-bottom:1px solid rgba(148,163,184,.14);text-align:left;white-space:nowrap}
  th{background:#1e293b;color:#cbd5e1}
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <h1>${esc(title)}</h1>
    <div class="muted">${esc(summary.sliceMode)} · ${esc(providerModeLabel)} · ${summary.experimentCount} experiments · ${summary.runCount} runs ${summary.filtersSummary ? `· ${esc(summary.filtersSummary)}` : ''}</div>
    ${driftBanner}
    <div class="kpis">
      ${spotlight(isZh ? '天花板冠军' : 'Ceiling', summary.recommendations.ceiling)}
      ${spotlight(isZh ? '最稳下限' : 'Most Reliable', summary.recommendations.mostReliable)}
      ${spotlight(isZh ? '最快交付' : 'Fastest', summary.recommendations.fastest)}
      ${spotlight(isZh ? '最高性价比' : 'Best Value', summary.recommendations.bestValue)}
    </div>
  </header>
  <div class="table-wrap"><table><thead><tr><th>#</th><th>Entity</th><th>Elo (95% CI)</th><th>Win%</th><th>Avg</th><th>Min / P10</th><th>Fail%</th><th>HardPass</th><th>Model Lat.</th><th>Reason Tok</th><th>Cost</th><th>Samples</th>${driftHeader}</tr></thead><tbody>${rows}</tbody></table></div>
</div>
</body>
</html>`;
}
