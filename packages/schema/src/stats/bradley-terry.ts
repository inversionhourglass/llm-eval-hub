export interface MatchExperiment {
  experimentId: string;
  entries: Array<{
    entityKey: string;
    score: number;
  }>;
}

export interface BradleyTerryOptions {
  tieTolerance?: number;
  priorStrength?: number;
  bootstrapSamples?: number;
  seed?: number;
  maxIterations?: number;
  tolerance?: number;
}

export interface BradleyTerryResult {
  entityKey: string;
  elo: number;
  eloLow: number;
  eloHigh: number;
  wins: number;
  losses: number;
  ties: number;
  matches: number;
  winRate: number;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface PairStats {
  entities: string[];
  wins: Map<string, number>;
  losses: Map<string, number>;
  ties: Map<string, number>;
  matches: Map<string, number>;
  pairWins: Map<string, number>;
  pairTotal: Map<string, number>;
}

function pairKey(a: string, b: string): string {
  return `${a}\0${b}`;
}

function accumulatePairs(experiments: readonly MatchExperiment[], tieTolerance: number): PairStats {
  const entitySet = new Set<string>();
  const wins = new Map<string, number>();
  const losses = new Map<string, number>();
  const ties = new Map<string, number>();
  const matches = new Map<string, number>();
  const pairWins = new Map<string, number>();
  const pairTotal = new Map<string, number>();

  const inc = (map: Map<string, number>, key: string, delta: number) => {
    map.set(key, (map.get(key) ?? 0) + delta);
  };

  for (const exp of experiments) {
    // If the same entity appears multiple times in one experiment, average its scores.
    const grouped = new Map<string, { sum: number; count: number }>();
    for (const entry of exp.entries) {
      entitySet.add(entry.entityKey);
      const prev = grouped.get(entry.entityKey);
      if (prev) {
        prev.sum += entry.score;
        prev.count += 1;
      } else {
        grouped.set(entry.entityKey, { sum: entry.score, count: 1 });
      }
    }
    const unique = [...grouped.entries()].map(([entityKey, v]) => ({
      entityKey,
      score: v.sum / v.count,
    }));

    for (let i = 0; i < unique.length; i += 1) {
      const a = unique[i];
      if (!a) continue;
      for (let j = i + 1; j < unique.length; j += 1) {
        const b = unique[j];
        if (!b) continue;
        const diff = a.score - b.score;
        inc(matches, a.entityKey, 1);
        inc(matches, b.entityKey, 1);
        inc(pairTotal, pairKey(a.entityKey, b.entityKey), 1);
        inc(pairTotal, pairKey(b.entityKey, a.entityKey), 1);

        if (Math.abs(diff) <= tieTolerance) {
          inc(ties, a.entityKey, 1);
          inc(ties, b.entityKey, 1);
          inc(pairWins, pairKey(a.entityKey, b.entityKey), 0.5);
          inc(pairWins, pairKey(b.entityKey, a.entityKey), 0.5);
        } else if (diff > 0) {
          inc(wins, a.entityKey, 1);
          inc(losses, b.entityKey, 1);
          inc(pairWins, pairKey(a.entityKey, b.entityKey), 1);
        } else {
          inc(wins, b.entityKey, 1);
          inc(losses, a.entityKey, 1);
          inc(pairWins, pairKey(b.entityKey, a.entityKey), 1);
        }
      }
    }
  }

  return {
    entities: [...entitySet].sort(),
    wins,
    losses,
    ties,
    matches,
    pairWins,
    pairTotal,
  };
}

function solveEloMap(
  stats: PairStats,
  priorStrength: number,
  maxIterations: number,
  tolerance: number,
): Map<string, number> {
  const { entities, pairWins, pairTotal } = stats;
  const eloMap = new Map<string, number>();
  if (entities.length === 0) return eloMap;
  if (entities.length === 1) {
    const only = entities[0];
    if (only) eloMap.set(only, 1500);
    return eloMap;
  }

  const strength = new Map<string, number>();
  for (const e of entities) {
    strength.set(e, 1);
  }

  const halfPrior = priorStrength / 2;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    let maxRelDelta = 0;
    const nextStrength = new Map<string, number>();

    for (const i of entities) {
      const pi = strength.get(i) ?? 1;
      let totalWins = halfPrior; // win share against dummy anchor opponent of strength 1.0
      let denom = priorStrength / (pi + 1); // total prior pseudo-matches against anchor

      for (const j of entities) {
        if (i === j) continue;
        const n = pairTotal.get(pairKey(i, j)) ?? 0;
        if (n === 0) continue;
        const pj = strength.get(j) ?? 1;
        totalWins += pairWins.get(pairKey(i, j)) ?? 0;
        denom += n / (pi + pj);
      }

      const updated = denom > 0 ? totalWins / denom : pi;
      nextStrength.set(i, updated);
      const relDelta = Math.abs(updated - pi) / Math.max(pi, 1e-9);
      if (relDelta > maxRelDelta) maxRelDelta = relDelta;
    }

    // Re-center geometric mean at 1.0 to keep magnitudes stable
    let logSum = 0;
    for (const e of entities) {
      logSum += Math.log(Math.max(nextStrength.get(e) ?? 1, 1e-12));
    }
    const geoMean = Math.exp(logSum / entities.length);
    for (const e of entities) {
      strength.set(e, (nextStrength.get(e) ?? 1) / geoMean);
    }

    if (maxRelDelta < tolerance) break;
  }

  for (const e of entities) {
    const p = Math.max(strength.get(e) ?? 1, 1e-12);
    const elo = 1500 + 400 * Math.log10(p);
    eloMap.set(e, Math.round(elo * 10) / 10);
  }

  return eloMap;
}

export function computeBradleyTerryElo(
  experiments: readonly MatchExperiment[],
  options: BradleyTerryOptions = {},
): Map<string, BradleyTerryResult> {
  const tieTolerance = options.tieTolerance ?? 1.0;
  const priorStrength = options.priorStrength ?? 0.5;
  const bootstrapSamples = options.bootstrapSamples ?? 200;
  const seed = options.seed ?? 42;
  const maxIterations = options.maxIterations ?? 200;
  const tolerance = options.tolerance ?? 1e-7;

  const baseStats = accumulatePairs(experiments, tieTolerance);
  const baseElo = solveEloMap(baseStats, priorStrength, maxIterations, tolerance);

  const bootElos = new Map<string, number[]>();
  for (const e of baseStats.entities) {
    bootElos.set(e, []);
  }

  if (bootstrapSamples > 0 && experiments.length > 0 && baseStats.entities.length > 1) {
    const rng = createMulberry32(seed);
    const n = experiments.length;
    for (let s = 0; s < bootstrapSamples; s += 1) {
      const sample: MatchExperiment[] = [];
      for (let i = 0; i < n; i += 1) {
        const idx = Math.floor(rng() * n);
        const picked = experiments[idx];
        if (picked) sample.push(picked);
      }
      const sampleStats = accumulatePairs(sample, tieTolerance);
      const sampleElo = solveEloMap(sampleStats, priorStrength, maxIterations, tolerance);
      for (const e of sampleStats.entities) {
        const val = sampleElo.get(e);
        if (val !== undefined) {
          bootElos.get(e)?.push(val);
        }
      }
    }
  }

  const results = new Map<string, BradleyTerryResult>();
  for (const e of baseStats.entities) {
    const elo = baseElo.get(e) ?? 1500;
    const samples = (bootElos.get(e) ?? []).slice().sort((a, b) => a - b);
    let eloLow = elo;
    let eloHigh = elo;
    if (samples.length >= 10) {
      const lowIdx = Math.floor(0.025 * (samples.length - 1));
      const highIdx = Math.ceil(0.975 * (samples.length - 1));
      eloLow = samples[lowIdx] ?? elo;
      eloHigh = samples[highIdx] ?? elo;
    }

    const wins = baseStats.wins.get(e) ?? 0;
    const losses = baseStats.losses.get(e) ?? 0;
    const ties = baseStats.ties.get(e) ?? 0;
    const matches = baseStats.matches.get(e) ?? 0;
    const winRate = matches > 0 ? Math.round(((wins + ties * 0.5) / matches) * 1000) / 10 : 0;

    results.set(e, {
      entityKey: e,
      elo,
      eloLow: Math.round(eloLow * 10) / 10,
      eloHigh: Math.round(eloHigh * 10) / 10,
      wins,
      losses,
      ties,
      matches,
      winRate,
    });
  }

  return results;
}
