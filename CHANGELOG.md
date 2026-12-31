## 2026-12-31 — Explicit import overlap and one-day additions

- Reviewed external history and planned roster imports can explicitly accept overlapping assignments, with warnings and a stored reason. Structural validation and ordinary scheduling rules remain unchanged.
- Add a temporary helper directly to an occurrence without creating a user. The manual locked assignment counts toward coverage; if needed, only the occurrence maximum is expanded.
- Create a dated one-off mission directly on the schedule, with optional locked participants and remaining open seats. Mission, category, occurrence and initial locks are transactionally saved together.

# Changelog

## Unreleased

- Improve schedule quality scoring with effective recovery, worst-quartile rest penalties, historical count variance and a soft one-third count-gap target. Track priority categories independently, favor longer prior recovery, and add bounded incumbent exchanges while preserving coverage and existing eligibility rules.

- Add a read-only two-operational-day analysis of saved assignments, with per-person effective work/rest hours, daily and aggregate summaries, complete task sequences, and review flags for overlaps, documented rest gaps, and repeated shifts.

- Keep the daily export at six four-hour bands, omit redundant guard clocks and overnight dates, label the readiness handover, and stack miscellaneous occurrences independently in the extra-duties column. Preserve full dated records in the detail sheet.

- Export only the selected operational day from the schedule arrows. Build the timetable from saved dated assignments rather than a fixed name/shift list, include overnight carry-over and one-off tasks, and add a complete dated assignment detail sheet.

- Store editable user nicknames, resolve exact aliases during roster imports without guessing ambiguous matches, and let operators save an unresolved source name as an alias from the draft.
- Define one-off missions directly from an import, with explicit capacity and requirements, precise dated clocks, and no reuse as a historical template on other dates.

- Include the conflicting assignment's full dated interval and exact overlap interval in import and manual assignment errors; distinguish conflicts with another imported row.

- Show a dated attendance headcount in user management, including commander rank breakdown, unique soldiers matching selected duty-family qualifications, and partial-day presence.

- Treat zero-before/zero-after duties as rest-compatible: allow them adjacent to active duties, count elapsed time toward rest between active duties while preserving occupancy and fairness, and distinguish these duties in the planning report.

- Default active/future operational-day imports to locked planning, automatically switch a loaded single-day roster with future shifts, and permit changing import mode without losing edited names. Treat planner-policy violations of externally prepared rosters as explicit warnings while retaining structural validation.

- Import a prepared operational-day roster as locked planned assignments, including next-calendar-day shifts, without confirming actual attendance. Validate future starts against the whole staged roster.
- Explicitly preserve differing historical occurrence clocks without modifying the recurring template or existing saved work.

- Open a separate, previewed and explicitly confirmed historical recording flow from the manual assignment editor for ended occurrences, using existing import validation.

- Keep command roles distinct in history imports, recognize grammatical and layout aliases, explain missing/date/clock/capacity conflicts, and allow explicit one-day command definitions copied from an existing command template without saving assignments.

- Accept separate date, start-clock, end-clock, task and person columns for structured history imports, including Excel serial date/time values and overnight intervals; preserve the legacy four-column format.

- Improve browser OCR table geometry with local-contrast rules, conservative deskew, numeric retry and review-only recovery of one interior clock row. Recognize unique catalog headings in note columns while preserving unresolved text for manual review. Add synthetic geometry and clock-run tests.

- Load the image-import wrapper with the initial application bundle to avoid obsolete lazy chunk URLs after deployments. Return genuine 404 responses for missing static and OCR assets rather than the application shell.

- Display a Hebrew recovery message if the browser cannot load the image recognition module after a deployment; do not reload automatically or discard the draft.

- Allow explicit per-row time edits or copying a selected definition’s time range directly in the historical grid; preserve source text and invalidate affected draft approvals.

- Normalize punctuation variants of Hebrew task abbreviations in historical import matching, without loosening personal-name matching or changing stored names.

- Explain row-level draft approval blockers and allow reversible exclusion of non-importable source lines. Improve browser OCR of titled tables, explicit merged-cell clock ranges, role prefixes and unique surname matching; keep mixed-period annotations for review.

- Autofill unique first-name matches in historical imports, suggest ambiguous matches without guessing, map ordered OCR cell lines to paired catalog roles, and provide cell-level draft approval with a persistent batch validation and save footer.

- Improve historical assignment import: select past planning dates, optionally reuse recurring templates before their start date, preserve actual occurrence snapshots, include explicitly confirmed in-progress rows without marking the planned end as actual, and preview import counts. Exact reimports remain idempotent.

- Run and display a selected 05:00-to-05:00 planning day, defaulting to tomorrow, while preserving full overnight assignment ranges and checking attendance through their actual end.

- Add name search to the manual assignment member picker, preserving selections and eligibility restrictions while filtering.

- Store planned assignment times and mission/category snapshots on newly created assignments; use snapshots for scheduling reads, fairness and occupied time. Legacy rows remain readable. Fix the empty scheduler response and overnight end-time calculation.

- Persist one independent occurrence per mission/date after a successful assignment validation; reuse its plan in later automatic and manual scheduling and return occurrence records with schedule reads.

- Preserve legacy assignment timelines before editing a mission definition. Temporarily block deletion of missions with saved assignments/occurrences and in-place edits or deletion of already-started assignments pending explicit historical editing.

## Completed-work import (development)

- Preview and confirm previously completed assignments from structured Excel/TSV or browser-local OCR of ruled tables.
- Preserve existing history, record actual timestamps, reject overlapping or out-of-range records and avoid duplicate imports.
- Allow attendance imports to create missing people without rank/qualifications; create marked qualification catalog entries from confirmed roster import.
- Support empty catalogs and explicit creation of fairness job categories.
- Add optional shared-operator server authentication and require it for production imports.

## Historical import table and recurring shift setup

- Present imported work as a chronological grid with merged time cells, editable names and cell-level mission selection; retain the detailed list as a fallback.
- Match existing missions by name and actual time range (including overnight occurrences); ambiguous matches stay unresolved.
- Open an empty historical grid from existing mission definitions and skip unused placeholders.
- Provide an explicitly previewed, atomic creation of equal-duration shifts across a full day without embedding any unit-specific template.

## Ongoing mission definitions and non-destructive stopping

- Mission creation automatically resolves the fairness category by name; the separate category field is removed from the normal form.
- New missions default to today's calendar date and no end date; optional date limits remain for one-off work and historical imports.
- Stop a named mission series in one transaction: snapshot legacy records, cancel future assignments/occurrences, truncate active planned intervals, and retain all historical data. Stopping does not certify actual attendance.

- Keep unsaved mission forms open on wheel or drag interactions; only explicit close or successful save dismisses them. Other popups close only on a deliberate backdrop click.

## Attendance import and time precision

- Read the two transition-hour columns relative to their respective date columns; preserve clock minutes in text and Excel numeric time cells.
- Share consistent half-open presence intervals between the server and browser; a departure ends presence and a return begins it, including at midnight. Reject missing transition times instead of guessing.
- Add regression tests for the report format, minute precision and year rollover. Existing whole-hour values remain compatible; reimport the original attendance file to recover minutes previously discarded.

## Bounded schedule search and run summary

- Preserve stored and dependent assignments, use the existing solution as the incumbent, and search alternative placements within a fixed budget; prefer coverage before weighted quality.
- Report unfilled openings with current-plan eligibility reasons, known rest deficits and search limits without claiming infeasibility after a timeout.
- Report normalized rest, workload and category balance, and the server time zone. Avoid automated assignments during specified early-departure rest windows; require a reason in the live editor for an exception.
- Provide a read-only schedule preview using the same planner, without creating occurrences or assignments.
- Compare recorded gaps before and after each proposed shift with its duration, report category-level gap averages and a ratio for shifts with both neighbors; do not treat missing history as observed rest.
- Optimize the mean of the summed-gap-to-duration ratios as a continuous objective, with no pass/fail cutoff at 2. Planning-only boundary estimates are distinguished from measured two-neighbor ratios.

## Focused rest report

- Highlight full-length assignments whose configured minimum rest matches the assignment duration on both sides; keep other assignments and the horizon-based planning estimate under expandable details.
- Include known-gap minimum, average and minimum-rest compliance counts per side. Do not treat unknown gaps as measurements or mix different rest requirements in one group.
- Leave scheduling, eligibility and the optimization objective unchanged.






