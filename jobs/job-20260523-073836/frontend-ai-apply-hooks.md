## POS Agent Revision: Remaining Lint Fixes

Job: job-20260523-073836

Applied the second revision for the remaining React hook lint findings.

Changes:

- Initialized stored user state with a useState initializer in App.jsx.
- Deferred initial fetch effects in MenuAdmin.jsx, POS.jsx, RestaurantSettings.jsx, and StaffAdmin.jsx to satisfy React 19 hook lint rules without disabling ESLint.

Verification:

- npm run lint: PASS
- npm run build: PASS

Commit: 0b6a718
