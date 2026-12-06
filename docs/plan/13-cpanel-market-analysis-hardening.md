# cPanel AI Market Analysis hardening

The deployed implementation is PHP + static browser assets; no Node runtime or separate server is required. `npm run package:cpanel` builds locally and creates an allowlisted PHP-only ZIP. Do not upload the upstream TradingAgents source to the web root or describe this panel as running upstream agents.

## What changed

- Source cross-check runs before the panel. Simulated, source-rejected, stale, closed or unknown-quality inputs do not reach AI. Delayed (but not stale) feeds may be used when other source gates allow them; the prompt states freshness and the last candle timestamp. The existing source rules do not always have an independent second feed.
- AI votes can veto a direction or lower confidence but cannot increase the rule engine's confidence or change its levels. No vote leaves rule-only analysis. The response note distinguishes a skipped panel from an unsuccessful provider call.
- Cache keys cover the actual prompt and selected provider/model identities; entries expire in 10 minutes and are bounded to 100. Changing market data that changes the prompt or model selection invalidates the vote cache.
- AI model selection obeys the existing provider enable/disable and free-model policy; OpenRouter requires an active discovered free model. An explicit unapproved model override is rejected. Free-model designation is not a billing guarantee: set provider-side spending limits.
- Numeric consistency checks validate displayed values with decimal rounding, including Bengali digits and negative signs. This is not a factual or semantic verification system: correct numbers can still be used in the wrong context, and explanations can still be wrong. News and macro releases are not provided to the panel prompt; do not treat it as a news check.
- Opportunity scores are heuristic rankings, not probabilities. Backtest evidence requires at least 30 resolved trades to judge the edge; unresolved trades are excluded, overlapping positions are possible, and expectancy excludes transaction costs. Insufficient edge alone does not block a ranking.

## Remaining operational limits

The main analysis panel does not share the bot's per-minute/day quota counters or enforce an atomic spending budget. Provider free tiers, API availability, server execution time, network connectivity and feed access vary. Set provider-side hard limits, monitor usage, and treat every result as fallible. It does not place trades.

PHP tests use PHP-WASM fixtures and mocked services, not the production hosting environment. Node-vs-PHP end-to-end parity is opt-in because its legacy test clears the Node server's history; run it only against an isolated test server. Production deployment and real keys/providers must be verified on the user's cPanel after backing up site and runtime data, preserving custom `.htaccess` settings, and checking authentication, demo fallback, live feed status, model activation and a manual demo analysis. No production credentials are included in the ZIP.
