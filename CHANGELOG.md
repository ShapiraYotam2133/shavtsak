# Changelog

## Unreleased

- Add name search to the manual assignment member picker, preserving selections and eligibility restrictions while filtering.

- Store planned assignment times and mission/category snapshots on newly created assignments; use snapshots for scheduling reads, fairness and occupied time. Legacy rows remain readable. Fix the empty scheduler response and overnight end-time calculation.

- Persist one independent occurrence per mission/date after a successful assignment validation; reuse its plan in later automatic and manual scheduling and return occurrence records with schedule reads.

- Preserve legacy assignment timelines before editing a mission definition. Temporarily block deletion of missions with saved assignments/occurrences and in-place edits or deletion of already-started assignments pending explicit historical editing.
