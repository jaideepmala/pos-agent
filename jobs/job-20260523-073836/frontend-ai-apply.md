## POS Agent Apply

Job: job-20260523-073836

Applied safe frontend lint fixes:

- Moved `getItemId` to module scope so child components can use it.
- Removed unused `UtensilsCrossed` import from `Kitchen.jsx`.
- Removed unused receipt-printing state/function from `POS.jsx`.

Verification:

- npm run lint: FAIL
- npm run build: PASS

Remaining lint failures, if any, are the React hook `set-state-in-effect` refactors planned for the next revision.
