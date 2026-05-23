## POS Agent Apply

Job: job-20260523-080815

Applied safe frontend lint fixes:

- Moved `getItemId` to module scope so child components can use it.
- Removed unused `UtensilsCrossed` import from `Kitchen.jsx`.
- Removed unused receipt-printing state/function from `POS.jsx`.
- Refactored initial state/fetch effects to satisfy React hook lint rules.

Verification:

- npm run lint: PASS
- npm run build: PASS
