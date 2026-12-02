import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { verifySelection } from "../src/selection.js";
import {
  InMemorySelectionStore,
  SelectionConflictError,
  runQuarterlySelection,
} from "../src/service.js";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `veh-${i}`);
let counter = 0;
const nextSeed = () => createHash("sha256").update(String(counter++)).digest("hex");

function setup() {
  const store = new InMemorySelectionStore();
  const load = vi.fn(async () => ids(100));
  const deps = { store, newSeedHex: nextSeed };
  const req = { companyId: "co-1", quarter: "2026-Q4", percentage: 25, loadActiveVehicleIds: load };
  return { store, load, deps, req };
}

describe("runQuarterlySelection", () => {
  it("creates one selection and returns the same one on the second run", async () => {
    const { deps, req, load } = setup();
    const first = await runQuarterlySelection(deps, req);
    const second = await runQuarterlySelection(deps, req);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record).toEqual(first.record);
    expect(load).toHaveBeenCalledTimes(1); // the second run does not even load vehicles
  });

  it("gives one winner when two runs start at the same time", async () => {
    const { deps, req } = setup();
    const [a, b] = await Promise.all([runQuarterlySelection(deps, req), runQuarterlySelection(deps, req)]);
    expect(a.record).toEqual(b.record);
    expect([a.created, b.created].sort()).toEqual([false, true]);
  });

  it("keeps companies and quarters separate", async () => {
    const { deps, req } = setup();
    const a = await runQuarterlySelection(deps, req);
    const b = await runQuarterlySelection(deps, { ...req, companyId: "co-2" });
    const c = await runQuarterlySelection(deps, { ...req, quarter: "2027-Q1" });
    expect(b.created && c.created).toBe(true);
    expect(new Set([a.record.snapshotHash, b.record.snapshotHash, c.record.snapshotHash]).size).toBe(3);
  });

  it("refuses to treat a different percentage as the same run", async () => {
    const { deps, req } = setup();
    await runQuarterlySelection(deps, req);
    await expect(runQuarterlySelection(deps, { ...req, percentage: 30 })).rejects.toBeInstanceOf(SelectionConflictError);
  });

  it("stores a record an auditor can verify later", async () => {
    const { deps, req } = setup();
    const { record } = await runQuarterlySelection(deps, req);
    expect(verifySelection(record, ids(100)).ok).toBe(true);
  });
});
