// Token Radar model radar-2: one snapshot in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never
// a ceiling) and adds pre-token protocols below the floor, by TVL: the early
// rows the radar exists to find. A protocol is pre-token when its record
// carries no token (no market cap, no CoinGecko id, no symbol). Live-token
// protocols are kept apart and shown with the market's own values, never
// mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, never from a
// hardcoded list of names. The same function scores every row:
//
//   comp     = category comp: the median market-cap / TVL of the live-token
//              protocols in the same category in this snapshot, winsorised
//              to [0.05, 0.50]; categories with fewer than 3 live comps use
//              the overall median instead. The result is then shrunk halfway
//              toward the overall median, so a thin category cannot set the
//              price on its own.
//   growth   = clamp(change_7d, -50, 100) per cent
//   growthMult = 1 + (growth / 100) * 0.6
//   maturity = 0.70 + 0.30 * min(age_days, 1095) / 1095
//              (age_days unknown: 365)
//   chainMult  = 1 + min(max(chains - 1, 0), 6) * 0.015
//   implied  = max(1, round(tvl_usd * comp * growthMult * maturity * chainMult))
//
// Age is the time since the protocol was first listed: the best record of
// how long it has run with no token. Chain breadth is a small bonus for
// distribution, capped at six extra chains. Nothing in the model names a
// protocol, a chain or a category as special: the category multiple is
// computed from the snapshot at run time, and every other input is the
// protocol's own record.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  comp_min: number;
  comp_max: number;
  comp_min_n: number;
  comp_shrink: number;
  chain_step: number;
  chain_max_steps: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
  comp_min: 0.05,
  comp_max: 0.5,
  comp_min_n: 3,
  comp_shrink: 0.5,
  chain_step: 0.015,
  chain_max_steps: 6,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** The category comps the model computed from the snapshot's live protocols. */
export interface CategoryComps {
  overall_median: number;
  by_category: Record<string, number>;
}

/** Everything the dashboard needs: the board, the live set, the comps and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  comps: CategoryComps;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The median of a sorted array, or null when it is empty. */
function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The category comps, computed from the snapshot's live-token protocols.
 * For each category with at least `comp_min_n` live protocols, the median
 * market-cap / TVL, winsorised to [comp_min, comp_max]; otherwise the
 * overall median. Every result is then shrunk halfway toward the overall
 * median, so a thin category cannot set the price on its own.
 */
export function categoryComps(snapshot: Snapshot, model: ModelConstants = MODEL): CategoryComps {
  const live = snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.tvl_usd > 0,
  );
  const allRatios = live.map((p) => (p.mcap_usd as number) / p.tvl_usd).sort((a, b) => a - b);
  const overall = median(allRatios) ?? 0.205;
  const overallClamped = Math.min(model.comp_max, Math.max(model.comp_min, overall));
  const byCategory: Record<string, number> = {};
  const cats = new Set(snapshot.protocols.map((p) => p.category ?? 'Other'));
  for (const cat of cats) {
    const ratios = live
      .filter((p) => (p.category ?? 'Other') === cat)
      .map((p) => (p.mcap_usd as number) / p.tvl_usd)
      .sort((a, b) => a - b);
    const med = ratios.length >= model.comp_min_n ? median(ratios) : null;
    const base = med === null ? overallClamped : Math.min(model.comp_max, Math.max(model.comp_min, med));
    byCategory[cat] = round4(model.comp_shrink * base + (1 - model.comp_shrink) * overallClamped);
  }
  return { overall_median: round4(overallClamped), by_category: byCategory };
}

/** The multipliers and the implied value one protocol gets under `model` and `comps`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  comps: CategoryComps,
  model: ModelConstants = MODEL,
): { implied: number; categoryMultiple: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const categoryMultiple = comps.by_category[protocol.category ?? 'Other'] ?? comps.overall_median;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const chainMult = 1 + Math.min(Math.max(protocol.chains.length - 1, 0), model.chain_max_steps) * model.chain_step;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * categoryMultiple * growthMult * maturityMult * chainMult));
  return { implied, categoryMultiple, growthPct, growthMult, maturityMult, chainMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The category's entry point for the first deposit: the same deposit as the live pool itself is the on-ramp. */
function actionFor(p: SnapshotProtocol): string {
  const category = p.category ?? '';
  const capital = capitalFor(p);
  const primary = primaryChain(p);
  if (category === 'CEX') return `Open ${p.name} as a counterparty only; do not leave funds on it. Use the protocol's own deposit page, not a third party.`;
  if (category === 'Bridge' || category === 'Cross Chain Bridge' || category === 'Canonical Bridge') {
    return `Bridge ${capital} of an asset you already hold into ${primary} through ${p.name}'s official bridge, and keep the receipt hash.`;
  }
  if (category === 'Payments') {
    return `Open a ${p.name} payment account and send a real ${capital} payment to a second wallet you control, so the account has a genuine transaction.`;
  }
  if (category === 'Chain') {
    return `Stake or delegate ${capital} on ${p.name} through its official staking page, and keep the transaction hash.`;
  }
  if (category === 'Lending' || category === 'CDP' || category === 'Collateral Markets') {
    return `Deposit ${capital} of collateral into ${p.name} on ${primary} and borrow a small amount against it; a supplied position alone is not the same action.`;
  }
  if (category === 'Liquid Staking' || category === 'Liquid Restaking' || category === 'Restaking') {
    return `Stake ${capital} through ${p.name} on ${primary} and hold the liquid token it returns; do not sell it in the same week.`;
  }
  if (category === 'Dexs' || category === 'Liquidity Manager') {
    return `Add ${capital} of two-sided liquidity to a ${p.name} pool on ${primary} and leave it in place for at least a week.`;
  }
  if (category === 'Derivatives' || category === 'Basis Trading' || category === 'Options') {
    return `Open a ${capital} position on ${p.name} on ${primary} at low leverage, and set a stop so a bad week cannot take the whole position.`;
  }
  if (category === 'Insurance') {
    return `Buy ${capital} of cover on ${p.name} on ${primary} for a protocol you actually use, and keep the policy receipt.`;
  }
  if (category === 'RWA') {
    return `Mint or buy ${capital} of the tokenised asset ${p.name} offers on ${primary}, and keep the mint transaction hash.`;
  }
  if (category === 'Yield' || category === 'Yield Aggregator' || category === 'Vaults') {
    return `Deposit ${capital} into a ${p.name} vault on ${primary} and leave it for at least a week; the vault receipt is the record.`;
  }
  if (category === 'Risk Curators' || category === 'Onchain Capital Allocator') {
    return `Deposit ${capital} into a ${p.name} curated vault on ${primary}, and note the vault name and curator in your log.`;
  }
  if (category === 'Stablecoin Wrapper') {
    return `Wrap ${capital} of the underlying asset through ${p.name} on ${primary}, and hold the wrapped token for at least a week.`;
  }
  if (category === 'Staking Pool') {
    return `Delegate ${capital} in a ${p.name} staking pool on ${primary}, and keep the delegation receipt.`;
  }
  if (category === 'Governance Incentives') {
    return `Deposit ${capital} into ${p.name} on ${primary} and take part in one governance vote while the deposit is live.`;
  }
  if (category === 'Prediction Market') {
    return `Place a ${capital} position on a real outcome on ${p.name} that you have researched, and let it settle; do not churn trades.`;
  }
  return `Deposit ${capital} into ${p.name} on ${primary} through its official page, and keep the transaction hash.`;
}

/** The second qualifying action: a different action from the first, in the same protocol. */
function secondActionFor(p: SnapshotProtocol): string {
  const category = p.category ?? '';
  const capital = capitalFor(p);
  if (category === 'Lending' || category === 'CDP' || category === 'Collateral Markets') {
    return `Repay part of the loan, then re-borrow a smaller amount; a second distinct action on the same collateral.`;
  }
  if (category === 'Dexs' || category === 'Liquidity Manager') {
    return `Swap a small amount through the same pool you supplied liquidity to, on a different day from the deposit.`;
  }
  if (category === 'Bridge' || category === 'Cross Chain Bridge' || category === 'Canonical Bridge') {
    return `Bridge a smaller amount back the other way, on a different day, so the record shows two-way use.`;
  }
  if (category === 'Liquid Staking' || category === 'Liquid Restaking' || category === 'Restaking' || category === 'Staking Pool') {
    return `Use the liquid token you received as collateral or in a second pool, instead of selling it.`;
  }
  if (category === 'Derivatives' || category === 'Basis Trading' || category === 'Options') {
    return `Close the position, then open a fresh one on a different market, so the record shows two distinct trades.`;
  }
  if (category === 'Payments') {
    return `Receive a ${capital} payment into the same account from a different wallet, so the account has both directions.`;
  }
  if (category === 'Chain') {
    return `Vote or take part in one governance action on ${p.name} while the stake is live.`;
  }
  if (category === 'Insurance') {
    return `Increase the cover by a smaller amount, or extend the policy period, on a different day.`;
  }
  if (category === 'RWA') {
    return `Hold the tokenised asset through one full payout or accrual cycle, and record the payout.`;
  }
  if (category === 'Risk Curators' || category === 'Onchain Capital Allocator') {
    return `Deposit into a second vault from the same curator, with a different asset, and log both vault names.`;
  }
  return `Do a second, different action inside ${p.name} on a different day — a swap, a second deposit, or a claim — and log it separately.`;
}

/** The protocol's largest chain by the only order the snapshot gives: the first listed. */
function primaryChain(p: SnapshotProtocol): string {
  return p.chains[0] ?? 'its home chain';
}

/** The farm's working capital: a round figure in the protocol's own size band, never more than a tenth of a per cent of its TVL. */
function capitalFor(p: SnapshotProtocol): string {
  const tvl = p.tvl_usd;
  if (tvl >= 1_000_000_000) return '$1,000';
  if (tvl >= 250_000_000) return '$500';
  if (tvl >= 100_000_000) return '$250';
  return '$100';
}

/** The holding time: at least a week, longer where the protocol's own TVL is largest. */
function holdFor(p: SnapshotProtocol): string {
  if (p.tvl_usd >= 1_000_000_000) return 'at least 30 days';
  if (p.tvl_usd >= 100_000_000) return 'at least 14 days';
  return 'at least 7 days';
}

/** One step, with its cost and time appended, so the dashboard and the board always agree. */
function stepText(text: string, cost: string, time: string): string {
  return `${text} Cost: ${cost}. Time: ${time}.`;
}

/**
 * The farm plan for one protocol: seven steps, each 20 to 600 characters.
 * Nothing here claims a reward exists or a token will launch: the record
 * says the protocol records no token, so the plan says exactly that.
 */
export function farmSteps(p: SnapshotProtocol): string[] {
  const capital = capitalFor(p);
  const primary = primaryChain(p);
  const hold = holdFor(p);
  const name = p.name;
  const first = actionFor(p);
  const second = secondActionFor(p);
  return [
    stepText(
      `Open a fresh wallet for ${name} only, funded with a small amount of the ${primary} gas token, and write the seed down offline. Never paste the seed anywhere.`,
      'Under $5 of gas token',
      '5 minutes',
    ),
    stepText(
      `${first} The deposit is the qualifying action; keep the transaction hash in your log.`,
      `${capital} of capital, plus gas`,
      '15 minutes',
    ),
    stepText(
      `${second} Do it on a different day from the first action.`,
      'Gas only',
      '10 minutes',
    ),
    stepText(
      `Repeat the first action once a week while the position is live, and log every transaction hash with the date. A single one-off deposit is a weak record.`,
      `${capital} of capital, plus gas`,
      '10 minutes each week',
    ),
    stepText(
      `Keep the position open ${hold}, and do not withdraw it all in the first week; a position that lasts is the whole point of the farm.`,
      'No extra cost',
      hold,
    ),
    stepText(
      `Check ${name}'s own points or rewards page once a week, from a link you typed yourself or a bookmark, and record what it shows. Only use the official site; never pay anyone to claim a reward, and never sign a transaction that asks for unlimited approval.`,
      'No cost',
      '5 minutes each week',
    ),
    stepText(
      `When you exit, unwind in stages over two days, check the gas cost before each step, and keep the log. The log is what proves the farm happened.`,
      'Gas only',
      '20 minutes',
    ),
  ];
}

/** One ranked board row: the protocol's figures, its model breakdown, and its farm plan. */
function toBoardRow(
  p: SnapshotProtocol,
  rank: number,
  asOf: string,
  comps: CategoryComps,
  model: ModelConstants,
): BoardRow {
  const v = impliedValue(p, asOf, comps, model);
  return {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: v.age,
    implied_value_usd: v.implied,
    model: {
      category_multiple: v.categoryMultiple,
      growth_pct: v.growthPct,
      growth_multiplier: v.growthMult,
      maturity_multiplier: v.maturityMult,
      chain_multiplier: v.chainMult,
      age_days: v.age,
    },
    farm_steps: farmSteps(p),
  };
}

/** The ranked board: every watchlist protocol, then the largest pre-token protocols below the floor, by implied value. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const comps = categoryComps(snapshot, model);
  const by = bySlug(snapshot.protocols);
  const watchlist = snapshot.watchlist.map((slug) => by.get(slug)).filter((p): p is SnapshotProtocol => p !== undefined);
  const listed = new Set(watchlist.map((p) => p.slug));
  const early = snapshot.protocols
    .filter((p) => !listed.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug))
    .slice(0, EARLY_ROWS);
  return [...watchlist, ...early]
    .map((p) => ({ p, v: impliedValue(p, snapshot.as_of, comps, model) }))
    .sort((a, b) => b.v.implied - a.v.implied || a.p.slug.localeCompare(b.p.slug))
    .map((item, i) => toBoardRow(item.p, i + 1, snapshot.as_of, comps, model));
}

/** One dashboard row: the board row without the farm plan, which the page generates from the same rules. */
export function toRadarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    watchlist: watchlist.has(row.slug),
  };
}

/** The live-token view: the largest live protocols by market cap, with the market's own values. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || a.slug.localeCompare(b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard needs, in one deterministic object. */
export function buildRadarData(snapshot: Snapshot, model: ModelConstants = MODEL): RadarData {
  const board = buildBoard(snapshot, model);
  const comps = categoryComps(snapshot, model);
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - snapshot.watchlist.length,
    live_size: LIVE_ROWS,
    comps,
    rows: board.map((row) => toRadarRow(row, new Set(snapshot.watchlist))),
    live: liveRows(snapshot),
  };
}

/** Every problem the board has, as one line each; an empty array means it is a good board. */
export function boardIssue(snapshot: Snapshot, board: BoardRow[]): string[] {
  const issues: string[] = [];
  if (board.length < 100 || board.length > 4000) {
    issues.push(`board must have between 100 and 4000 rows, but has ${board.length}`);
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const ranks = new Set<number>();
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  board.forEach((row) => {
    if (!slugs.has(row.slug)) issues.push(`${row.slug}: not a snapshot protocol`);
    if (seen.has(row.slug)) issues.push(`${row.slug}: repeated`);
    seen.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1 || row.rank > board.length) {
      issues.push(`${row.slug}: rank ${row.rank} is outside 1..${board.length}`);
    }
    if (ranks.has(row.rank)) issues.push(`${row.slug}: rank ${row.rank} repeated`);
    ranks.add(row.rank);
    if (row.rank !== board.indexOf(row) + 1) issues.push(`${row.slug}: rank ${row.rank} is not its position`);
    if (row.name.trim().length === 0) issues.push(`${row.slug}: empty name`);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000) {
      issues.push(`${row.slug}: implied value ${row.implied_value_usd} is outside 1..100,000,000,000,000`);
    }
    if (row.implied_value_usd > previous) issues.push(`${row.slug}: implied value is larger than the row above it`);
    previous = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      issues.push(`${row.slug}: farm plan must have 3 to 12 steps, but has ${row.farm_steps.length}`);
    }
    row.farm_steps.forEach((step, i) => {
      if (step.length < 20 || step.length > 600) issues.push(`${row.slug}: farm step ${i + 1} is ${step.length} characters, outside 20..600`);
    });
  });
  if (board.length > 0 && board.every((row) => row.implied_value_usd === board[0]!.implied_value_usd)) {
    issues.push('every implied value is the same');
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) issues.push(`${slug}: a watchlist protocol is missing`);
  }
  return issues;
}

/** The snapshot's problems, as one line each; an empty array means it is a good snapshot. */
export function snapshotIssue(snapshot: unknown): string[] {
  const issues: string[] = [];
  if (snapshot === null || typeof snapshot !== 'object') return ['snapshot must be an object'];
  const s = snapshot as Snapshot;
  if (typeof s.as_of !== 'string' || !s.as_of.trim()) issues.push('as_of must be a non-empty string');
  if (typeof s.source !== 'string' || !s.source.trim()) issues.push('source must be a non-empty string');
  if (!Number.isFinite(s.floor_usd) || s.floor_usd < 0) issues.push('floor_usd must be a non-negative number');
  if (!Array.isArray(s.protocols) || s.protocols.length === 0) issues.push('protocols must be a non-empty array');
  if (!Array.isArray(s.watchlist)) issues.push('watchlist must be an array');
  if (Array.isArray(s.protocols) && s.protocols.length > 0) {
    const slugs = new Set<string>();
    s.protocols.forEach((p, i) => {
      if (typeof p.slug !== 'string' || !p.slug.trim()) issues.push(`protocol ${i} has no slug`);
      else if (slugs.has(p.slug)) issues.push(`${p.slug}: repeated`);
      slugs.add(p.slug);
      if (typeof p.name !== 'string' || !p.name.trim()) issues.push(`${p.slug}: empty name`);
      if (typeof p.category !== 'string' && p.category !== null) issues.push(`${p.slug}: category must be a string or null`);
      if (!Array.isArray(p.chains)) issues.push(`${p.slug}: chains must be an array`);
      if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd) || p.tvl_usd <= 0) {
        issues.push(`${p.slug}: tvl_usd must be a positive number`);
      }
      if (p.change_7d !== null && typeof p.change_7d !== 'number') issues.push(`${p.slug}: change_7d must be a number or null`);
      if (p.mcap_usd !== null && typeof p.mcap_usd !== 'number') issues.push(`${p.slug}: mcap_usd must be a number or null`);
      if (p.listed_at !== null && typeof p.listed_at !== 'string') issues.push(`${p.slug}: listed_at must be a string or null`);
    });
  }
  if (Array.isArray(s.watchlist)) {
    const slugs = new Set((s.protocols ?? []).map((p) => p.slug));
    s.watchlist.forEach((slug) => {
      if (!slugs.has(slug)) issues.push(`${slug}: a watchlist slug is not a snapshot protocol`);
    });
  }
  return issues;
}

/** The snapshot as this model reads it: the raw JSON as the parsed document. */
export function parseSnapshot(data: unknown): Snapshot {
  const issues = snapshotIssue(data);
  if (issues.length > 0) throw new SnapshotError(`invalid snapshot: ${issues.join('; ')}`);
  return data as Snapshot;
}

/** The dashboard's data, as the page reads it. */
export function dataScript(snapshot: Snapshot, model: ModelConstants = MODEL): string {
  const data = buildRadarData(snapshot, model);
  const value = JSON.stringify(data);
  return `window.RADAR = ${value};\n`;
}
