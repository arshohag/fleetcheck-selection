import { randomBytes } from "node:crypto";
import { selectVehicles, toBasisPoints, validateQuarter, type SelectionResult } from "./selection.js";

export interface StoredSelection extends SelectionResult {
  /** Kept secret until the pick is made; stored with the result so an auditor can reproduce it */
  seedHex: string;
  /** Frozen input snapshot; today's active fleet may differ when an auditor verifies later. */
  snapshotVehicleIds: string[];
  createdAt: string;
}

/**
 * Storage port. In Postgres, insertIfAbsent is:
 *   INSERT ... ON CONFLICT (company_id, quarter) DO NOTHING RETURNING *
 * followed by a SELECT when nothing was inserted. See db/schema.sql.
 */
export interface SelectionStore {
  get(companyId: string, quarter: string): Promise<StoredSelection | undefined>;
  insertIfAbsent(record: StoredSelection): Promise<{ record: StoredSelection; created: boolean }>;
}

export class InMemorySelectionStore implements SelectionStore {
  private readonly rows = new Map<string, StoredSelection>();
  private key(companyId: string, quarter: string) {
    return `${companyId}|${quarter}`;
  }
  async get(companyId: string, quarter: string) {
    return this.rows.get(this.key(companyId, quarter));
  }
  async insertIfAbsent(record: StoredSelection) {
    const k = this.key(record.companyId, record.quarter);
    const existing = this.rows.get(k);
    if (existing) return { record: existing, created: false };
    this.rows.set(k, record);
    return { record, created: true };
  }
}

export class SelectionConflictError extends Error {}

export interface RunRequest {
  companyId: string;
  quarter: string;
  percentage: number;
  /** Called only when no selection exists yet. Must return ACTIVE vehicle ids at this moment. */
  loadActiveVehicleIds: () => Promise<readonly string[]>;
}

export interface RunDeps {
  store: SelectionStore;
  /** Injectable for tests. Production uses a CSPRNG. */
  newSeedHex?: () => string;
  now?: () => Date;
}

/**
 * Idempotent: the first call for (company, quarter) creates the selection,
 * every later call returns that same record and never loads vehicles again.
 * Two concurrent first calls end with one winner; both callers get the winner's record.
 */
export async function runQuarterlySelection(
  deps: RunDeps,
  req: RunRequest,
): Promise<{ record: StoredSelection; created: boolean }> {
  validateQuarter(req.quarter);
  const bp = toBasisPoints(req.percentage);

  const existing = await deps.store.get(req.companyId, req.quarter);
  if (existing) return { record: assertSameRequest(existing, bp), created: false };

  const vehicleIds = await req.loadActiveVehicleIds();
  const seedHex = (deps.newSeedHex ?? (() => randomBytes(32).toString("hex")))();
  const result = selectVehicles({
    companyId: req.companyId,
    quarter: req.quarter,
    percentage: req.percentage,
    vehicleIds,
    seedHex,
  });
  const record: StoredSelection = {
    ...result,
    seedHex,
    snapshotVehicleIds: [...vehicleIds].sort(),
    createdAt: (deps.now ?? (() => new Date()))().toISOString(),
  };

  const outcome = await deps.store.insertIfAbsent(record);
  return { record: assertSameRequest(outcome.record, bp), created: outcome.created };
}

function assertSameRequest(record: StoredSelection, percentageBp: number): StoredSelection {
  if (record.percentageBp !== percentageBp) {
    throw new SelectionConflictError(
      `A selection for ${record.companyId} ${record.quarter} already exists with ${record.percentageBp / 100}%, ` +
        `refusing to treat a request for ${percentageBp / 100}% as the same run`,
    );
  }
  return record;
}
