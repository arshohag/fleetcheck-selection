# Changelog

Notable changes to FleetCheck quarterly vehicle selection are recorded here.

## [1.1.0] - 2026-12-02

### Added

- A JSON file-backed store for local, single-process use. It persists one selection per company and quarter.
- The generated seed and exact eligible-vehicle snapshot with each saved selection, so a saved result can be audited later.
- An interview demo covering first and repeated requests, consecutive quarters, auditor verification, a small-fleet edge case, and percentage conflicts.
- Tests for persistence across store instances and concurrent inserts using the same store instance.

### Changed

- Updated the Vitest development dependency to 5.1.2 and documented the Node.js 22.12 minimum for the current toolchain.
- Expanded the README with local storage behavior and its single-process limitation.

### Verified

- `npm test`: 28 tests passed across 3 files.
- `npm run demo`: completed successfully and demonstrated that a repeated request returns the saved result.

### Limitations

- The local JSON store is intended for demos and one application process. Deployments with multiple processes or concurrent writers should use a database with a unique constraint on `(company_id, quarter)`.

