import { JsonFileSelectionStore, runQuarterlySelection } from "../src/index.js";

const vehicleIds = Array.from({ length: 20 }, (_, index) => `FC-${1001 + index}`);
const { record, created } = await runQuarterlySelection(
  { store: new JsonFileSelectionStore(".data/selections.json") },
  {
    companyId: "demo-company",
    quarter: "2026-Q4",
    percentage: 25,
    loadActiveVehicleIds: async () => vehicleIds,
  },
);

console.log("FleetCheck quarterly selection demo");
console.log(JSON.stringify({ created, ...record }, null, 2));
