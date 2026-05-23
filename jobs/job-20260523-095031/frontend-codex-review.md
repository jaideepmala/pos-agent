**Findings**

None.

**Required Fixes**

None.

**Verification Notes**

Reviewed the current working-tree diff against `main`; it only adds helper text and small scoped styles in `src/pages/RestaurantSettings.jsx`. Confirmed `serviceCharge` is used as a flat amount in `src/pages/POS.jsx`, so the helper text matches current POS behavior.

Ran `npm run lint`: passed. `git diff --check` also passed, though Git emitted macOS temp-cache warnings due the read-only sandbox.