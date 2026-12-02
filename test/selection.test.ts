import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SelectionInputError,
  selectVehicles,
  selectionCount,
  verifySelection,
  type VerifiableSelection,
} from "../src/selection.js";

const seed = (n: number | string) => createHash("sha256").update(String(n)).digest("hex");
const ids = (n: number) => Array.from({ length: n }, (_, i) => `veh-${String(i).padStart(6, "0")}`);
const base = { companyId: "co-1", quarter: "2026-Q4", percentage: 25, seedHex: seed("base") };

describe("selection count", () => {
  it.each([
    [20, 2500, 5],
    [3, 2500, 1], // small fleet: rounds up, never skipped
    [0, 2500, 0],
    [10, 0, 0],
    [10, 10000, 10],
    [7, 1250, 1], // 0.875 -> 1
    [101, 1000, 11], // 10.1 -> 11
    [200_000, 2500, 50_000],
  ])("n=%i at %i bp picks %i", (n, bp, expected) => {
    expect(selectionCount(n, bp)).toBe(expected);
  });
});

describe("selectVehicles", () => {
  it("gives the same result for the same inputs", () => {
    const a = selectVehicles({ ...base, vehicleIds: ids(200) });
    const b = selectVehicles({ ...base, vehicleIds: ids(200) });
    expect(b).toEqual(a);
    expect(a.selectedIds).toHaveLength(50);
  });

  it("does not depend on the order the vehicles arrive in", () => {
    const list = ids(200);
    const shuffled = [...list].reverse();
    expect(selectVehicles({ ...base, vehicleIds: shuffled })).toEqual(selectVehicles({ ...base, vehicleIds: list }));
  });

  it("changes with the seed, the quarter and the company", () => {
    const list = ids(200);
    const a = selectVehicles({ ...base, vehicleIds: list }).selectedIds;
    expect(selectVehicles({ ...base, seedHex: seed("other"), vehicleIds: list }).selectedIds).not.toEqual(a);
    expect(selectVehicles({ ...base, quarter: "2027-Q1", vehicleIds: list }).selectedIds).not.toEqual(a);
    expect(selectVehicles({ ...base, companyId: "co-2", vehicleIds: list }).selectedIds).not.toEqual(a);
  });

  it("only returns eligible, unique vehicles", () => {
    const list = ids(50);
    const { selectedIds } = selectVehicles({ ...base, vehicleIds: list });
    expect(new Set(selectedIds).size).toBe(selectedIds.length);
    for (const id of selectedIds) expect(list).toContain(id);
  });

  it("handles empty fleets, 0% and 100%", () => {
    expect(selectVehicles({ ...base, vehicleIds: [] }).selectedIds).toEqual([]);
    expect(selectVehicles({ ...base, percentage: 0, vehicleIds: ids(10) }).selectedIds).toEqual([]);
    expect(selectVehicles({ ...base, percentage: 100, vehicleIds: ids(10) }).selectedIds).toEqual(ids(10));
  });

  it("rejects bad input", () => {
    const v = ids(5);
    expect(() => selectVehicles({ ...base, percentage: -1, vehicleIds: v })).toThrow(SelectionInputError);
    expect(() => selectVehicles({ ...base, percentage: 101, vehicleIds: v })).toThrow(SelectionInputError);
    expect(() => selectVehicles({ ...base, percentage: Number.NaN, vehicleIds: v })).toThrow(SelectionInputError);
    expect(() => selectVehicles({ ...base, percentage: 12.345, vehicleIds: v })).toThrow(SelectionInputError);
    expect(() => selectVehicles({ ...base, quarter: "2026-Q5", vehicleIds: v })).toThrow(SelectionInputError);
    expect(() => selectVehicles({ ...base, seedHex: "abc", vehicleIds: v })).toThrow(SelectionInputError);
    expect(() => selectVehicles({ ...base, vehicleIds: ["a", "a"] })).toThrow(SelectionInputError);
  });

  it("gives every vehicle the same chance (20 vehicles, 25%, 4000 runs)", () => {
    const list = ids(20);
    const counts = new Map(list.map((id) => [id, 0]));
    const runs = 4000;
    for (let i = 0; i < runs; i++) {
      for (const id of selectVehicles({ ...base, seedHex: seed(i), vehicleIds: list }).selectedIds) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    for (const [, c] of counts) {
      expect(c / runs).toBeGreaterThan(0.21);
      expect(c / runs).toBeLessThan(0.29); // expected 0.25, one std dev is about 0.007
    }
  });

  it("does not exclude vehicles picked last quarter", () => {
    const list = ids(20);
    let overlap = 0;
    const runs = 2000;
    for (let i = 0; i < runs; i++) {
      const q1 = selectVehicles({ ...base, quarter: "2026-Q3", seedHex: seed(`a${i}`), vehicleIds: list }).selectedIds;
      const q2 = new Set(selectVehicles({ ...base, quarter: "2026-Q4", seedHex: seed(`b${i}`), vehicleIds: list }).selectedIds);
      overlap += q1.filter((id) => q2.has(id)).length;
    }
    // independent picks of 5 from 20 overlap by 5*5/20 = 1.25 on average; exclusion would give 0
    expect(overlap / runs).toBeGreaterThan(1.1);
    expect(overlap / runs).toBeLessThan(1.4);
  });

  it("works for 200,000 vehicles in a few seconds", () => {
    const list = ids(200_000);
    const t0 = performance.now();
    const r = selectVehicles({ ...base, vehicleIds: list });
    const ms = performance.now() - t0;
    expect(r.selectedCount).toBe(50_000);
    expect(ms).toBeLessThan(8000);
    console.log(`200,000 vehicles selected in ${Math.round(ms)} ms`);
  });
});

describe("verifySelection (the auditor's check)", () => {
  const list = ids(200);
  const result = selectVehicles({ ...base, vehicleIds: list });
  const stored: VerifiableSelection = { ...result, seedHex: base.seedHex };

  it("accepts an untouched record", () => {
    expect(verifySelection(stored, list)).toEqual({ ok: true, reasons: [] });
  });

  it("detects a changed result", () => {
    const tampered = { ...stored, selectedIds: [...stored.selectedIds.slice(1), "veh-999999"].sort() };
    expect(verifySelection(tampered, list).reasons).toContain("selection_mismatch");
  });

  it("detects a different vehicle list (for example a vehicle added later)", () => {
    expect(verifySelection(stored, [...list, "veh-new"]).reasons).toContain("snapshot_mismatch");
  });

  it("detects a swapped seed", () => {
    const out = verifySelection({ ...stored, seedHex: seed("swapped") }, list);
    expect(out.ok).toBe(false);
    expect(out.reasons).toContain("seed_commitment_mismatch");
  });
});
