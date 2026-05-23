Implemented the helper text under the restaurant tables input in [RestaurantSettings.jsx](/Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/RestaurantSettings.jsx:35). The tables input is now wrapped in a full-width field block with a small muted hint: “Enter table names separated by commas, for example T1, T2, Patio, Takeaway.”

Checks:
- `npm run build` passed.
- `npm run lint` did not pass due to existing lint errors in multiple files, including pre-existing `react-hooks/set-state-in-effect` patterns and unrelated undefined/unused variables.