import { serverConfig } from "../config.js";
import { loadKeeperDeployment, type KeeperDeployment } from "../keeper/onchain.js";
import {
  readManagedTerms,
  replaceManagedTerms,
  type ManagedTermRecord,
  type TermStoreOptions,
} from "./store.js";

export type ManagedTermStatus = "upcoming" | "active" | "matured";

export type ManagedTerm = ManagedTermRecord & {
  status: ManagedTermStatus;
};

export type TermLifecycleResult = {
  terms: ManagedTerm[];
  activeTerm: ManagedTerm | null;
  upcomingTerm: ManagedTerm | null;
  createdTerms: ManagedTerm[];
  configuredTerms: ManagedTerm[];
};

export type EnsureTermLifecycleDeps = {
  now?: () => Date;
  store?: TermStoreOptions;
  deploymentLoader?: () => KeeperDeployment;
  onchainConfigurer?: (term: ManagedTerm) => Promise<{ txHash?: string }>;
  durationDays?: number;
  rolloverLeadMs?: number;
  baseRateBps?: number;
  rateScalarBps?: number;
  autoConfigureOnchain?: boolean;
  forceCreateNext?: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKLY_TERM_ANCHOR_MS = Date.UTC(1970, 0, 5, 8, 0, 0, 0);

function cycleDurationMs(durationDays: number): number {
  return durationDays * DAY_MS;
}

function cycleStartAt(now: Date, durationDays: number): Date {
  const durationMs = cycleDurationMs(durationDays);
  const offsetMs = now.getTime() - WEEKLY_TERM_ANCHOR_MS;
  const cyclesSinceAnchor = Math.floor(offsetMs / durationMs);
  return new Date(WEEKLY_TERM_ANCHOR_MS + cyclesSinceAnchor * durationMs);
}

function cycleMaturityAt(startsAt: Date, durationDays: number): Date {
  return new Date(startsAt.getTime() + cycleDurationMs(durationDays));
}

function deriveStatus(record: ManagedTermRecord, now: Date): ManagedTermStatus {
  const nowMs = now.getTime();
  const startsAtMs = new Date(record.startsAt).getTime();
  const maturityAtMs = new Date(record.maturityAt).getTime();
  if (nowMs < startsAtMs) return "upcoming";
  if (nowMs >= maturityAtMs) return "matured";
  return "active";
}

function withStatus(record: ManagedTermRecord, now: Date): ManagedTerm {
  return {
    ...normalizeRecord(record),
    status: deriveStatus(record, now),
  };
}

function parseSequence(termId: string): number | null {
  const match = /^TERM-\d+D-(\d+)$/.exec(termId);
  if (!match) return null;
  return Number(match[1]);
}

function termLabel(durationDays: number, sequence: number): string {
  return `TERM-${durationDays}D-${String(sequence).padStart(3, "0")}`;
}

function termName(maturityAt: string): string {
  const date = new Date(maturityAt);
  if (Number.isNaN(date.getTime())) {
    return "term-unknown";
  }
  const yyyy = String(date.getUTCFullYear());
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `term-${yyyy}${mm}${dd}`;
}

function normalizeRecord(record: ManagedTermRecord): ManagedTermRecord {
  return {
    ...record,
    termName: termName(record.maturityAt),
  };
}

function safeLoadDeployment(loader?: () => KeeperDeployment): KeeperDeployment | undefined {
  if (loader) {
    return loader();
  }

  try {
    return loadKeeperDeployment();
  } catch {
    return undefined;
  }
}

function nextSequence(records: ManagedTermRecord[], deployment?: KeeperDeployment): number {
  const fromRecords = records.map((term) => term.sequence);
  const fromDeployment = deployment?.termLabel ? parseSequence(deployment.termLabel) : null;
  const max = Math.max(0, ...fromRecords, fromDeployment ?? 0);
  return max + 1;
}

function bootstrapInitialTerm(
  now: Date,
  durationDays: number,
  baseRateBps: number,
  rateScalarBps: number,
  deployment?: KeeperDeployment
): ManagedTermRecord {
  const termId = deployment?.termLabel || termLabel(durationDays, 1);
  const sequence = parseSequence(termId) ?? 1;
  const startsAt = cycleStartAt(now, durationDays);
  const maturityAt = cycleMaturityAt(startsAt, durationDays).toISOString();
  return {
    termId,
    termName: termName(maturityAt),
    sequence,
    durationDays,
    baseRateBps,
    rateScalarBps,
    startsAt: startsAt.toISOString(),
    maturityAt,
    createdAt: now.toISOString(),
    source: deployment?.termLabel ? "bootstrap" : "scheduler",
  };
}

function buildNextTerm(
  anchorStartAt: Date,
  now: Date,
  records: ManagedTermRecord[],
  durationDays: number,
  baseRateBps: number,
  rateScalarBps: number,
  deployment?: KeeperDeployment
): ManagedTermRecord {
  const sequence = nextSequence(records, deployment);
  const maturityAt = cycleMaturityAt(anchorStartAt, durationDays).toISOString();
  return {
    termId: termLabel(durationDays, sequence),
    termName: termName(maturityAt),
    sequence,
    durationDays,
    baseRateBps,
    rateScalarBps,
    startsAt: anchorStartAt.toISOString(),
    maturityAt,
    createdAt: now.toISOString(),
    source: "scheduler",
  };
}

function selectActiveTerm(terms: ManagedTerm[]): ManagedTerm | null {
  return terms.find((term) => term.status === "active") ?? null;
}

function selectUpcomingTerm(terms: ManagedTerm[]): ManagedTerm | null {
  return terms.find((term) => term.status === "upcoming") ?? null;
}

export async function listManagedTermsWithStatus(
  deps: Pick<EnsureTermLifecycleDeps, "now" | "store"> = {}
): Promise<ManagedTerm[]> {
  const now = deps.now?.() ?? new Date();
  const records = await readManagedTerms(deps.store);
  return records.map((record) => withStatus(record, now));
}

export async function resolveSettlementTerm(
  deps: Pick<EnsureTermLifecycleDeps, "now" | "store"> = {}
): Promise<ManagedTerm | null> {
  const terms = await listManagedTermsWithStatus(deps);
  const matured = terms.filter((term) => term.status === "matured");
  if (matured.length > 0) {
    return matured[matured.length - 1] ?? null;
  }

  return terms.find((term) => term.status === "active") ?? terms[terms.length - 1] ?? null;
}

export async function resolveTradingTerms(
  deps: Pick<EnsureTermLifecycleDeps, "now" | "store"> = {}
): Promise<{ activeTerm: ManagedTerm | null; upcomingTerm: ManagedTerm | null; terms: ManagedTerm[] }> {
  const terms = await listManagedTermsWithStatus(deps);
  return {
    activeTerm: selectActiveTerm(terms),
    upcomingTerm: selectUpcomingTerm(terms),
    terms,
  };
}

export async function ensureTermLifecycle(deps: EnsureTermLifecycleDeps = {}): Promise<TermLifecycleResult> {
  const now = deps.now?.() ?? new Date();
  const durationDays = deps.durationDays ?? serverConfig.termDurationDays;
  const rolloverLeadMs = deps.rolloverLeadMs ?? serverConfig.termRolloverLeadMs;
  const baseRateBps = deps.baseRateBps ?? serverConfig.termBaseRateBps;
  const rateScalarBps = deps.rateScalarBps ?? serverConfig.termRateScalarBps;
  const autoConfigureOnchain = deps.autoConfigureOnchain ?? serverConfig.termAutoConfigureOnchainEnabled;
  const deployment = safeLoadDeployment(deps.deploymentLoader);

  const records = await readManagedTerms(deps.store);
  if (records.length === 0) {
    records.push(bootstrapInitialTerm(now, durationDays, baseRateBps, rateScalarBps, deployment));
  }

  let terms = records.map((record) => withStatus(record, now));
  const created: ManagedTermRecord[] = [];
  const configured: ManagedTermRecord[] = [];

  let activeTerm = selectActiveTerm(terms);
  let upcomingTerm = selectUpcomingTerm(terms);

  if (!activeTerm && !upcomingTerm) {
    const next = buildNextTerm(now, now, records, durationDays, baseRateBps, rateScalarBps, deployment);
    records.push(next);
    created.push(next);
    terms = records.map((record) => withStatus(record, now));
    activeTerm = selectActiveTerm(terms);
    upcomingTerm = selectUpcomingTerm(terms);
  }

  if (activeTerm) {
    const timeToMaturityMs = new Date(activeTerm.maturityAt).getTime() - now.getTime();
    const shouldCreateNext = deps.forceCreateNext === true || timeToMaturityMs <= rolloverLeadMs;
    if (shouldCreateNext && !upcomingTerm) {
      const next = buildNextTerm(
        new Date(activeTerm.maturityAt),
        now,
        records,
        durationDays,
        baseRateBps,
        rateScalarBps,
        deployment
      );
      records.push(next);
      created.push(next);
      terms = records.map((record) => withStatus(record, now));
      activeTerm = selectActiveTerm(terms);
      upcomingTerm = selectUpcomingTerm(terms);
    }
  }

  if (autoConfigureOnchain && deps.onchainConfigurer) {
    for (const term of terms) {
      if ((term.status !== "active" && term.status !== "upcoming") || term.configuredOnchainAt) {
        continue;
      }

      const result = await deps.onchainConfigurer(term);
      const record = records.find((item) => item.termId === term.termId);
      if (!record) {
        continue;
      }
      record.configuredOnchainAt = now.toISOString();
      record.configureTxHash = result.txHash;
      configured.push(record);
    }
    terms = records.map((record) => withStatus(record, now));
    activeTerm = selectActiveTerm(terms);
    upcomingTerm = selectUpcomingTerm(terms);
  }

  await replaceManagedTerms(records, deps.store);

  return {
    terms,
    activeTerm,
    upcomingTerm,
    createdTerms: created.map((record) => withStatus(record, now)),
    configuredTerms: configured.map((record) => withStatus(record, now)),
  };
}

export function startTermScheduler(
  fn: () => Promise<void>,
  input: {
    enabled?: boolean;
    intervalMs?: number;
    initialDelayMs?: number;
  } = {}
): NodeJS.Timeout | null {
  const enabled = input.enabled ?? serverConfig.termSchedulerEnabled;
  if (!enabled) {
    console.info("LiYield term scheduler disabled");
    return null;
  }

  const intervalMs = input.intervalMs ?? serverConfig.termSchedulerIntervalMs;
  const initialDelayMs = input.initialDelayMs ?? serverConfig.termSchedulerInitialDelayMs;

  const run = async () => {
    try {
      await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Term scheduler cycle failed: ${message}`);
    }
  };

  const initialRun = setTimeout(() => {
    void run();
  }, initialDelayMs);

  const interval = setInterval(() => {
    void run();
  }, intervalMs);

  console.info(`LiYield term scheduler enabled: interval=${intervalMs}ms initialDelay=${initialDelayMs}ms`);

  void initialRun;
  return interval;
}
