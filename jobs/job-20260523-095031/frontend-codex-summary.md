## Codex Agent Run

Job: job-20260523-095031
Request: add a short helper text under the service charge input

### Roles

- Builder Codex edited the repo.
- Reviewer Codex reviewed the diff.
- Fixer skipped because reviewer required no fixes.

### Verification

- lint: PASS
- build: PASS

### Review

**Findings**

None.

**Required Fixes**

None.

**Verification Notes**

Reviewed the current working-tree diff against `main`; it only adds helper text and small scoped styles in `src/pages/RestaurantSettings.jsx`. Confirmed `serviceCharge` is used as a flat amount in `src/pages/POS.jsx`, so the helper text matches current POS behavior.

Ran `npm run lint`: passed. `git diff --check` also passed, though Git emitted macOS temp-cache warnings due the read-only sandbox.
