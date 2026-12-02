import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonFileSelectionStore } from "../src/file-store.js";
import { runQuarterlySelection } from "../src/service.js";

const vehicleIds = ["veh-3", "veh-1", "veh-2"];
const seedHex = "ab".repeat(32);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function createStorePath() {
  const directory = await mkdtemp(join(tmpdir(), "fleetcheck-store-"));
  temporaryDirectories.push(directory);
  return join(directory, "nested", "selections.json");
}

describe("JsonFileSelectionStore", () => {
  it("persists the seed and exact vehicle snapshot across store instances", async () => {
    const filePath = await createStorePath();
    const first = await runQuarterlySelection(
      { store: new JsonFileSelectionStore(filePath), newSeedHex: () => seedHex },
      {
        companyId: "co-1",
        quarter: "2026-Q4",
        percentage: 25,
        loadActiveVehicleIds: async () => vehicleIds,
      },
    );
    const loadAgain = vi.fn(async () => ["changed-fleet"]);
    const second = await runQuarterlySelection(
      { store: new JsonFileSelectionStore(filePath) },
      {
        companyId: "co-1",
        quarter: "2026-Q4",
        percentage: 25,
        loadActiveVehicleIds: loadAgain,
      },
    );

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record).toEqual(first.record);
    expect(second.record.seedHex).toBe(seedHex);
    expect(second.record.snapshotVehicleIds).toEqual(["veh-1", "veh-2", "veh-3"]);
    expect(loadAgain).not.toHaveBeenCalled();
  });

  it("stores valid JSON and serializes concurrent inserts from one store instance", async () => {
    const filePath = await createStorePath();
    const store = new JsonFileSelectionStore(filePath);
    const req = {
      companyId: "co-1",
      quarter: "2026-Q4",
      percentage: 25,
      loadActiveVehicleIds: async () => vehicleIds,
    };
    const deps = { store, newSeedHex: () => seedHex };

    const results = await Promise.all([
      runQuarterlySelection(deps, req),
      runQuarterlySelection(deps, req),
    ]);
    const saved = JSON.parse(await readFile(filePath, "utf8")) as { records: unknown[] };

    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(results[0]?.record).toEqual(results[1]?.record);
    expect(saved.records).toHaveLength(1);
  });
});
