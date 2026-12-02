import { createHash, createHmac } from "node:crypto";

/**
 * Pure selection logic. No I/O, no clock, no hidden randomness:
 * the same input always gives the same output, so an auditor can re-run it.
 *
 * Method: give every eligible vehicle an independent pseudo-random score
 * HMAC-SHA256(seed, companyId | quarter | vehicleId) and take the k lowest.
 * Independent uniform scores + "take the k lowest" is a uniformly random
 * k-subset, so every vehicle has exactly the same chance (k / n).
 */

export const ALGORITHM_VERSION = "hmac-sha256-lowest-k/v1";

export interface SelectionInput {
  companyId: string;
  /** e.g. "2026-Q4" */
  quarter: string;
  /** 0..100, at most two decimals (e.g. 25 or 12.5) */
  percentage: number;
  /** Ids of the company's active vehicles at snapshot time */
  vehicleIds: readonly string[];
  /** 32 random bytes as 64 hex characters */
  seedHex: string;
}

export interface SelectionResult {
  companyId: string;
  quarter: string;
  /** percentage in basis points (25% = 2500), avoids floating point drift */
  percentageBp: number;
  eligibleCount: number;
  selectedCount: number;
  /** SHA-256 over the sorted eligible ids: proves which list the pick used */
  snapshotHash: string;
  /** SHA-256 of the seed bytes: lets us publish a commitment before the pick */
  seedCommitment: string;
  algorithmVersion: string;
  /** Sorted ascending */
  selectedIds: string[];
}

export class SelectionInputError extends Error {}

const QUARTER_RE = /^\d{4}-Q[1-4]$/;
const SEED_RE = /^[0-9a-f]{64}$/;

export function validateQuarter(quarter: string): void {
  if (!QUARTER_RE.test(quarter)) {
    throw new SelectionInputError(`Invalid quarter "${quarter}", expected format YYYY-Q1..Q4`);
  }
}

export function toBasisPoints(percentage: number): number {
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    throw new SelectionInputError(`Percentage must be between 0 and 100, got ${percentage}`);
  }
  const bp = Math.round(percentage * 100);
  if (Math.abs(percentage * 100 - bp) > 1e-6) {
    throw new SelectionInputError(`Percentage supports at most two decimals, got ${percentage}`);
  }
  return bp;
}

/**
 * How many vehicles to pick. Rounds UP, so a small fleet is never skipped:
 * 25% of 3 vehicles is 1, not 0. 0% picks nobody; 100% picks everybody.
 * Integer maths only.
 */
export function selectionCount(eligibleCount: number, percentageBp: number): number {
  if (eligibleCount <= 0 || percentageBp <= 0) return 0;
  const k = Math.floor((eligibleCount * percentageBp + 9999) / 10000);
  return Math.min(eligibleCount, Math.max(1, k));
}

export function canonicalIds(vehicleIds: readonly string[]): string[] {
  const sorted = [...vehicleIds].sort(compareStrings);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1]) {
      throw new SelectionInputError(`Duplicate vehicle id "${sorted[i]}"`);
    }
  }
  return sorted;
}

export function snapshotHash(companyId: string, quarter: string, sortedIds: readonly string[]): string {
  const h = createHash("sha256");
  h.update(`${companyId}\n${quarter}\n`);
  for (const id of sortedIds) h.update(`${id}\n`);
  return h.digest("hex");
}

export function seedCommitment(seedHex: string): string {
  assertSeed(seedHex);
  return createHash("sha256").update(Buffer.from(seedHex, "hex")).digest("hex");
}

function assertSeed(seedHex: string): void {
  if (!SEED_RE.test(seedHex)) {
    throw new SelectionInputError("Seed must be 32 bytes as 64 lowercase hex characters");
  }
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function selectVehicles(input: SelectionInput): SelectionResult {
  validateQuarter(input.quarter);
  assertSeed(input.seedHex);
  const percentageBp = toBasisPoints(input.percentage);
  const sorted = canonicalIds(input.vehicleIds);
  const k = selectionCount(sorted.length, percentageBp);

  const key = Buffer.from(input.seedHex, "hex");
  const prefix = `${input.companyId}\u0000${input.quarter}\u0000`;

  let selectedIds: string[] = [];
  if (k > 0) {
    const scored = sorted.map((id) => ({
      id,
      score: createHmac("sha256", key).update(prefix + id).digest("hex"),
    }));
    // Lowest score wins. Ties (practically impossible) fall back to id, so the order stays deterministic.
    scored.sort((a, b) => compareStrings(a.score, b.score) || compareStrings(a.id, b.id));
    selectedIds = scored.slice(0, k).map((s) => s.id).sort(compareStrings);
  }

  return {
    companyId: input.companyId,
    quarter: input.quarter,
    percentageBp,
    eligibleCount: sorted.length,
    selectedCount: selectedIds.length,
    snapshotHash: snapshotHash(input.companyId, input.quarter, sorted),
    seedCommitment: seedCommitment(input.seedHex),
    algorithmVersion: ALGORITHM_VERSION,
    selectedIds,
  };
}

export interface VerifiableSelection extends SelectionResult {
  seedHex: string;
}

export interface VerificationOutcome {
  ok: boolean;
  reasons: string[];
}

/**
 * What an auditor runs. Pass the STORED snapshot of eligible vehicle ids
 * (not today's vehicle table: fleets change after the pick).
 */
export function verifySelection(stored: VerifiableSelection, snapshotVehicleIds: readonly string[]): VerificationOutcome {
  const reasons: string[] = [];
  try {
    if (stored.algorithmVersion !== ALGORITHM_VERSION) {
      reasons.push(`unknown_algorithm_version:${stored.algorithmVersion}`);
    }
    if (seedCommitment(stored.seedHex) !== stored.seedCommitment) reasons.push("seed_commitment_mismatch");

    const sorted = canonicalIds(snapshotVehicleIds);
    if (snapshotHash(stored.companyId, stored.quarter, sorted) !== stored.snapshotHash) {
      reasons.push("snapshot_mismatch");
    }

    const recomputed = selectVehicles({
      companyId: stored.companyId,
      quarter: stored.quarter,
      percentage: stored.percentageBp / 100,
      vehicleIds: sorted,
      seedHex: stored.seedHex,
    });
    const same =
      recomputed.selectedIds.length === stored.selectedIds.length &&
      recomputed.selectedIds.every((id, i) => id === stored.selectedIds[i]);
    if (!same) reasons.push("selection_mismatch");
  } catch (e) {
    reasons.push(`invalid_record:${(e as Error).message}`);
  }
  return { ok: reasons.length === 0, reasons };
}
