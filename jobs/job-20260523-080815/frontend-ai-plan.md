## AI Plan

Job: job-20260523-080815
Repository: restaurant-pos
Request: fix existing frontend lint errors

### Analyzer Result

npm run lint: FAIL

### Findings

- /Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/Kitchen.jsx:3:46 - no-unused-vars - 'UtensilsCrossed' is defined but never used
- /Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/POS.jsx:135:49 - no-undef - 'getItemId' is not defined
- /Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/POS.jsx:160:45 - no-undef - 'getItemId' is not defined
- /Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/POS.jsx:172:33 - no-undef - 'getItemId' is not defined
- /Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/POS.jsx:465:9 - no-unused-vars - 'printReceipt' is assigned a value but never used

### Proposed Fix Strategy

- Fix undefined symbols and unused imports first because they are direct correctness issues.
- For React hook lint failures, refactor initialization/fetch patterns carefully instead of disabling rules.
- Re-run `npm run lint` after the targeted fixes.
- Re-run `npm run build` to verify production bundling still passes.

### Raw Analyzer Output

```text
> pos-web@0.0.0 lint
> eslint .


/Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/App.jsx
  91:21  error  Error: Calling setState synchronously within an effect can trigger cascading renders

Effects are intended to synchronize state between React and external systems such as manually updating the DOM, state management libraries, or other platform APIs. In general, the body of an effect should do one or both of the following:
* Update external systems with the latest state from React.
* Subscribe for updates from some external system, calling setState in a callback function when external state changes.

Calling setState synchronously within an effect body causes cascading renders that can hurt performance, and is not recommended. (https://react.dev/learn/you-might-not-need-an-effect).

  89 |   useEffect(() => {
  90 |     const storedUser = localStorage.getItem("user");
> 91 |     if (storedUser) setUser(JSON.parse(storedUser));
     |                     ^^^^^^^ Avoid calling setState() directly within an effect
  92 |   }, []);
  93 |
  94 |   const logout = () => {  react-hooks/set-state-in-effect

/Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/Kitchen.jsx
  3:46  error  'UtensilsCrossed' is defined but never used  no-unused-vars

/Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/MenuAdmin.jsx
  28:5  error  Error: Calling setState synchronously within an effect can trigger cascading renders

Effects are intended to synchronize state between React and external systems such as manually updating the DOM, state management libraries, or other platform APIs. In general, the body of an effect should do one or both of the following:
* Update external systems with the latest state from React.
* Subscribe for updates from some external system, calling setState in a callback function when external state changes.

Calling setState synchronously within an effect body causes cascading renders that can hurt performance, and is not recommended. (https://react.dev/learn/you-might-not-need-an-effect).

  26 |
  27 |   useEffect(() => {
> 28 |     fetchProducts();
     |     ^^^^^^^^^^^^^ Avoid calling setState() directly within an effect
  29 |   }, [fetchProducts]);
  30 |
  31 |   useEffect(() => {  react-hooks/set-state-in-effect

/Users/joy/restaurant-pos-ai-automation/restaurant-pos/src/pages/POS.jsx
  135:49  error  'getItemId' is not defined                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               no-undef
  160:45  error  'getItemId' is not defined                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               no-undef
  172:33  error  'getItemId' is not defined                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               no-undef
  382:5   error  Error: Calling setState synchronously within an effect can trigger cascading renders

Effects are intended to synchronize state between React and external systems such as manually updating the DOM, state management libraries, or other platform APIs. In general, the body of an effect should do one or both of the following:
* Update external systems with the latest state from React.
* Subscribe for updates from some external system, calling setState in a callback function when external state changes.

Calling setState synchronously within an effect body causes cascading renders that can hurt performance, and is not recommended. (https://react.dev/learn/you-might

... truncated ...
```

### Safety Gate

This plan does not change code. The next command should apply a controlled revision, run checks, push, and comment again.
