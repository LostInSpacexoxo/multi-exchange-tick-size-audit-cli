# Instrument audit v0.1.0

## Goal
Deliver a typed ESM library and CLI to compare public trading rules, audit a candidate and prepare or explicitly submit a limit order through ten Siebly SDKs.

## Decisions
- Use spot instruments where available and document venue-specific product mappings and USD proxies. Keep unknown limits explicit. Use decimal arithmetic for increments and directional rounding. Report original violations separately from normalized values.
- Isolate public fetch failures by venue. Provide deterministic offline fixtures and table, JSON and spreadsheet-safe CSV.
- Keep signing and attribution in each SDK. Default to previews. Require explicit live intent, credentials and fresh public rules. Refuse fixture writes. Serialize risk checks and durable reservations locally, count unresolved attempts conservatively and only cancel journaled orders.
- Cap requested and rounded orders at $100. For sells, reserve at least the bid value of rounded quantity. Enforce $250 per rolling hour (session), $500 per rolling 24 hours and three unresolved/open orders across the journal.
- Disclose Hyperliquid referral and 0.1% builder fee before live use.

## Acceptance criteria
All ten adapters expose comparable rules and references, typed order templates and owned cancellation. Enforce per-order, aggregate and open-order limits. Ship CLI, declarations, MIT license and usage examples in a clean npm package.

## Test plan
Check exact rounding, limits, failure isolation, exports, CLI formats, fixture safety, journal and caps offline. Intercept actual signed SDK requests locally for all ten venues and inspect attribution. Verify types, lint, build and clean tarball installation. Verify the live public test refuses to run without opt-in. Do not contact production during development.
