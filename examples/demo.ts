import {
  JsonFileSelectionStore,
  SelectionConflictError,
  runQuarterlySelection,
  selectVehicles,
  verifySelection,
} from "../src/index.js";

const store = new JsonFileSelectionStore(".data/selections.json");
const vehicleIds = Array.from({ length: 20 }, (_, index) => `FC-${1001 + index}`);
const request = (quarter: string, ids = vehicleIds, percentage = 25) => ({
  companyId: "demo-company",
  quarter,
  percentage,
  loadActiveVehicleIds: async () => ids,
});
const summarize = (record: Awaited<ReturnType<typeof runQuarterlySelection>>["record"]) => ({
  companyId: record.companyId,
  quarter: record.quarter,
  percentage: `${record.percentageBp / 100}%`,
  eligibleCount: record.eligibleCount,
  selectedIds: record.selectedIds,
  snapshotHash: record.snapshotHash,
  seedCommitment: record.seedCommitment,
  seedHex: record.seedHex,
});

console.log("FleetCheck quarterly-selection interview demo");
console.log("Local records are saved in .data/selections.json.\n");

const firstRun = await runQuarterlySelection({ store }, request("2026-Q4"));
console.log("1. First request: select 25% of a 20-vehicle fleet");
console.log(JSON.stringify({ createdThisRun: firstRun.created, ...summarize(firstRun.record) }, null, 2));

const repeatedRun = await runQuarterlySelection({ store }, request("2026-Q4"));
console.log("\n2. Repeat the same company and quarter");
console.log(
  JSON.stringify(
    {
      createdThisRun: repeatedRun.created,
      sameSelection: repeatedRun.record.selectedIds.join() === firstRun.record.selectedIds.join(),
      sameSeed: repeatedRun.record.seedHex === firstRun.record.seedHex,
      selectedIds: repeatedRun.record.selectedIds,
    },
    null,
    2,
  ),
);

const nextQuarter = await runQuarterlySelection({ store }, request("2027-Q1"));
const overlap = nextQuarter.record.selectedIds.filter((id) => firstRun.record.selectedIds.includes(id));
console.log("\n3. Run the next quarter with the same 20 eligible vehicles");
console.log(
  JSON.stringify(
    {
      createdThisRun: nextQuarter.created,
      quarter: nextQuarter.record.quarter,
      selectedIds: nextQuarter.record.selectedIds,
      overlapWithPreviousQuarter: overlap,
      allPreviousPicksRemainEligible: firstRun.record.selectedIds.every((id) => vehicleIds.includes(id)),
    },
    null,
    2,
  ),
);

const verification = verifySelection(firstRun.record, firstRun.record.snapshotVehicleIds);
console.log("\n4. Auditor verifies the saved seed and frozen vehicle snapshot");
console.log(JSON.stringify({ ok: verification.ok, reasons: verification.reasons }, null, 2));

console.log("\n5. A 25% pick from a three-vehicle fleet rounds up to one");
const smallFleet = selectVehicles({
  companyId: "small-demo-company",
  quarter: "2026-Q4",
  percentage: 25,
  vehicleIds: ["FC-A", "FC-B", "FC-C"],
  seedHex: "ab".repeat(32),
});
console.log(JSON.stringify({ eligibleCount: smallFleet.eligibleCount, selectedCount: smallFleet.selectedCount, selectedIds: smallFleet.selectedIds }, null, 2));

console.log("\n6. A different percentage for an existing company and quarter is rejected");
try {
  await runQuarterlySelection({ store }, request("2026-Q4", vehicleIds, 30));
  throw new Error("Expected a percentage conflict");
} catch (error) {
  if (!(error instanceof SelectionConflictError)) throw error;
  console.log(error.message);
}
