import { randomBytes } from "node:crypto";
import { selectVehicles } from "../src/selection.js";

const vehicleIds = Array.from({ length: 20 }, (_, index) => `FC-${1001 + index}`);
const seedHex = randomBytes(32).toString("hex");

const result = selectVehicles({
  companyId: "demo-company",
  quarter: "2026-Q4",
  percentage: 25,
  vehicleIds,
  seedHex,
});

console.log("FleetCheck quarterly selection demo");
console.log(JSON.stringify({ ...result, seedHex }, null, 2));
