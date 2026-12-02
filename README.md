# FleetCheck: quarterly random selection (Part 4, Option A)

Picks a percentage of a company's active vehicles at random for a surprise inspection.
Fair (every vehicle has the same chance), reproducible by an auditor, safe to run twice,
and fast from 20 to 200,000 vehicles.

## Run it

Needs Node 22.12 or newer.

```bash
npm install
npm run demo     # print a sample selection and its verification data
npm test          # 26 tests
npm run typecheck
```

The demo walks through a first quarterly pick, an idempotent repeat, the next quarter, auditor
verification, a small-fleet rounding edge case, and a conflicting percentage. It stores generated
seeds and exact sorted vehicle snapshots in `.data/selections.json`, so rerunning the command returns
the same records (`created: false` for records already saved). The file is ignored by Git; remove it
to start the scenarios over. This local JSON store is for a single-process demo; use the database
schema below for deployments with multiple processes or concurrent writers.

## How it works

1. **Score.** Each eligible vehicle gets `HMAC-SHA256(seed, companyId | quarter | vehicleId)`.
2. **Pick.** The `k` vehicles with the lowest scores are selected.
   Independent uniform scores plus "take the lowest k" give a uniformly random k-subset,
   so every vehicle has exactly the same chance, `k / n`.
3. **Count.** `k = ceil(n x percentage)`, minimum 1 for any non-empty fleet at more than 0%.
   Integer maths in basis points (25% = 2500), so there is no floating point drift.
4. **Record.** One row per company and quarter stores: the seed, the percentage, the exact sorted
   eligible vehicle ids, a SHA-256 hash of those ids (`snapshotHash`), a hash of the seed
   (`seedCommitment`), the algorithm version and the selected ids. The demo persists this record in
   `.data/selections.json`; production can store the id list in S3 with Object Lock (`db/schema.sql`).

### Why an auditor can reproduce it
`verifySelection(record, snapshotIds)` recomputes the whole pick from the stored seed and snapshot
and compares it with the stored result. It reports `snapshot_mismatch`, `seed_commitment_mismatch`
or `selection_mismatch` if anything was changed. The algorithm has no clock, no global state and
no dependence on input order.

### Why a company cannot predict it
The seed is 32 random bytes from a CSPRNG, created at pick time and not known to anyone before.
It is stored with the result, so the pick is reproducible afterwards, but not predictable beforehand.
Hardening for production: publish `seedCommitment` (the hash of the seed) at the start of the quarter
or run, then reveal the seed after the pick. Nobody can swap the seed afterwards without breaking the hash.

### Why running it twice gives one selection
`runQuarterlySelection` first looks for an existing record for (company, quarter) and returns it.
If none exists it picks, then writes with `INSERT ... ON CONFLICT (company_id, quarter) DO NOTHING`.
Two runs at the same moment both try, one wins, and both callers receive the winner's record
(tested). The database constraint `UNIQUE (company_id, quarter)` makes this true even if the
application code has a bug. Records are immutable (triggers in `db/schema.sql`). Asking again with a
different percentage is rejected with `SelectionConflictError` instead of being silently ignored.

### Last quarter's vehicles stay eligible
The function takes no history, so a vehicle picked last quarter has the same chance this quarter.
A test checks that picks in two quarters overlap about as much as independent draws would (not zero).

## Complexity

n = eligible vehicles, k = vehicles picked.

| Step | Time | Space |
|---|---|---|
| Sort ids and check duplicates | O(n log n) | O(n) |
| Score each vehicle (HMAC) | O(n) | O(n) |
| Sort by score and take k | O(n log n) | O(n) |
| Snapshot hash | O(n) | O(1) |
| Verify | same as selecting | O(n) |

Overall selection is O(n log n) time and O(n) space. The local JSON store reads and rewrites its
records on insertion, so that part is O(r + n) for r stored runs and an n-vehicle snapshot. Measured:
200,000 vehicles in about 0.5 s on a laptop-class machine.
A bounded heap would bring the pick step to O(n log k); not needed at this size.

## Edge cases

**One the brief does not mention: the fleet changes after the pick.**
A vehicle can be sold, deactivated or added after the selection. If an auditor verifies against today's
vehicle table, the hash will not match even though nothing was wrong. So the eligible list is frozen at pick
time (hashed and stored in S3 with Object Lock) and verification always uses that snapshot.
The test "detects a different vehicle list" covers it. A related rule to confirm with the client:
a selected vehicle that is deactivated before inspection is not replaced by another pick, as that
would change the fairness argument.

Also handled: fleets so small that the percentage gives less than one vehicle (rounded up to 1),
empty fleets, 0% and 100%, duplicate ids (rejected), invalid quarter, percentage or seed (rejected),
and the same vehicle being picked in consecutive quarters (allowed, as required).

## Assumptions
- "Active" means active at the moment the run starts, decided by the caller (`loadActiveVehicleIds`).
- The quarter is passed in as `YYYY-Qn`. Which timezone defines a quarter boundary is for the caller.
- Percentages have at most two decimals.

## Layout
```
src/selection.ts   pure selection and verification logic
src/service.ts     idempotent run + storage interface + in-memory store
db/schema.sql      Postgres table, unique constraint, immutability triggers
test/              26 tests: determinism, uniformity, idempotency, concurrency, tampering, 200k scale
```
