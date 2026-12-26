# multi-exchange-tick-size-audit-cli

Compare tick sizes, quantity steps and order minimums across ten venues. Audit a limit order or preview the exact arguments for an SDK call. Requires Node.js 22.12+ and npm.

```sh
npm install multi-exchange-tick-size-audit-cli
npx multi-exchange-tick-size-audit-cli audit --symbol BTC/USDT --notional-usd 50 --fixture
```

> **Hyperliquid referral and 0.1% builder fee**
> On live orders and cancellations the [Hyperliquid SDK](https://github.com/sieblyio/hyperliquid-api) attempts to set the `SIEBLY` referral. Orders carry a **0.1% builder fee** when approval is confirmed. With a main wallet the SDK can attempt approval in the background. API wallets cannot grant approval. If approval is missing or cannot be verified, the SDK can proceed without the builder. Review [builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) before enabling live use. Hyperliquid here trades perpetuals.

To install from GitHub with npm, use the following commands. The Git install builds the TypeScript sources during preparation.

```sh
npm install github:LostInSpacexoxo/multi-exchange-tick-size-audit-cli
npx multi-exchange-tick-size-audit-cli --help
```

## Compare markets

```sh
npx multi-exchange-tick-size-audit-cli compare-specs --symbol ETH/USDT --exchanges coinbase,kucoin,okx --fixture
```

Fixture output from synthetic books and rules

```text
Exchange  Market    Tick  Step        Px dp  Qty dp  Min qty  Max qty  Min USD  Mid      Tick bps
coinbase  ETH-USD   0.01  0.00000001  2      8       0.0001   -        1        2999.95  0.033334
kucoin    ETH-USDT  0.1   0.00000001  1      8       0.0001   -        0.1      2999.95  0.333339
okx       ETH-USDT  0.1   0.00000001  1      8       0.0001   -        -        2999.95  0.333339
```

Omit `--fixture` for current public market data without credentials. Omit `--exchanges` to query all ten. Fixtures cover BTC, ETH and SOL. Use `--table` (default), `--json` or `--csv` with either report. CSV prefixes possible spreadsheet formulas, including negative values, with an apostrophe. JSON preserves decimal strings. A missing limit appears as `-` or JSON `null`. It is skipped in the audit.

Use `BASE/USDT`, `BASE/USDC` or `BASE/USD`. Coinbase and Kraken always map to USD spot pairs, with BTC mapped to XBT on Kraken. Hyperliquid uses the base asset's USDC-settled perpetual. The other seven use the requested spot quote. **These mappings also apply to live orders.** Check the native symbol and market before proceeding. USD values assume USDT and USDC at parity, with no conversion, fee or basis adjustment.

## Audit an order

```sh
npx multi-exchange-tick-size-audit-cli audit --symbol BTC/USDT --price 60000.123 --quantity 0.000831 --exchanges binance,hyperliquid --fixture
```

Fixture output

```text
Exchange     Market   Tick  Step     Px dp  Qty dp  Min qty  Max qty  Min USD  Mid      Tick bps  Audit  Price     Quantity  Px Δ bps  USD Δ bps   Final  Violations         Final issues
binance      BTCUSDT  0.01  0.00001  2      5       0.00001  9000     5        59999.5  0.001667  FAIL   60000.12  0.00083   -0.0005   -12.034194  PASS   tickSize|stepSize  -
hyperliquid  BTC      1     0.00001  0      5       0.00001  -        10       59999.5  0.166668  FAIL   60000     0.00083   -0.0205   -12.05417   PASS   tickSize|stepSize  -
```

- `Audit` checks the original order. `Final` checks the displayed rounded price and quantity. A violation is a report result. Invalid input or an unavailable venue produces a nonzero exit code. Healthy rows remain available.
- Choose `--quantity` in base units or `--notional-usd` (audit default 100). The default side is buy. An omitted price takes the best ask for buys or best bid for sells.
- `--rounding floor` is the default for both fields. Choose `ceil` or `nearest` (ties up) to change it. With a USD target the auditor rounds price first, then computes whole lots at that price using exact decimal remainders. Rounding can overspend or cross the spread. The auditor never increases size just to meet a minimum.
- One basis point is 0.01%. Tick bps uses the book midpoint. Signed drift is 10,000 times the change divided by the original value, rounded to six decimal places. JSON includes quantity drift. A recurring base quantity is displayed to 40 decimal places.
- Hyperliquid's [price grid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size) depends on magnitude and size precision. Comparison uses the midpoint, audit uses the candidate price. Its [perpetual minimum](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses) is USD 10. HTX uses [side-specific quantity caps](https://huobiapi.github.io/docs/spot/v1/en/#get-market-symbols-setting) when supplied.

## Preview and live safeguards

```sh
npx multi-exchange-tick-size-audit-cli plan-order --symbol BTC/USDT --side buy --notional-usd 50 --exchange binance --fixture
npx multi-exchange-tick-size-audit-cli cancel-owned --exchange binance --order-id "$ORDER_ID"
```

Both commands default to **dry run** and print JSON. The cancellation preview requires an existing open journal entry. Planning requires a side and one size, defaults to Binance, and accepts `--price` and `--rounding`. It returns an audit, GTC limit template, caps and reserved USD. The SDK adds signing and attribution at submission. HTX substitutes the account ID at that point. A precision pass cannot guarantee acceptance, liquidity, balance, margin, price bands or execution.

Only adding **`--live`** with the corresponding environment variables enables a real action. Fixture submissions are refused. Live planning re-fetches rules and prices, so the preview can change. The fee notice goes to stderr. Provide credentials through a secure process environment and keep request tracing disabled. Use trade and read permissions only.

| Venue | Environment variables |
| --- | --- |
| Binance, Bybit, Gate.io, Kraken | Uppercase venue prefix plus `_API_KEY` and `_API_SECRET`, e.g. `BINANCE_API_KEY` and `BINANCE_API_SECRET` |
| KuCoin, OKX, Bitget | Same two plus `KUCOIN_API_PASSPHRASE`, `OKX_API_PASSPHRASE` or `BITGET_API_PASSPHRASE` respectively |
| Coinbase | `COINBASE_API_KEY` and `COINBASE_API_SECRET` (Advanced Trade key name and signing key, literal `\n` accepted for PEM) |
| HTX | `HTX_API_KEY`, `HTX_API_SECRET`, `HTX_ACCOUNT_ID` |
| Hyperliquid | `HYPERLIQUID_PRIVATE_KEY` (prefer an API wallet) and `HYPERLIQUID_ACCOUNT_ADDRESS` (account it trades for) |

**Fixed limits** apply across venues sharing the local journal.

- USD 100 per requested and normalized order, including previews. A sell reserves the higher of its normalized limit and current bid times quantity.
- Live submissions allow USD 250 per rolling hour (session), USD 500 per rolling 24 hours and at most three open or pending entries. Canceled and filled amounts still count toward turnover. These measures cover local reservations only. They cannot bound future fill prices, fees or activity from other machines.
- The CLI locks `~/.multi-exchange-tick-size-audit/` and persists a reservation in `orders.json` before sending. Keep this directory private and intact. Live cancellation requires the same credential fingerprint, exchange and a unique open order ID. The symbol comes from the journal.
- Unknown submissions stay pending. Unconfirmed cancellations stay open. There is no background fill monitor. After a crash, timeout or later fill, stop trading and reconcile against venue history before retrying. Back up the journal and preserve timestamps and amounts. Mark verified fills as `filled` and confirmed cancellations as `canceled` with the confirmed order ID. Remove a stale `lock` directory only after verifying no writer is running. Never fabricate an order ID.

## Typed ESM library

```ts
import { audit, compareSpecs, planOrder } from "multi-exchange-tick-size-audit-cli";

const markets = await compareSpecs("SOL/USDT", { fixture: true });
for (const market of markets) {
  if ("error" in market) console.error(market.exchange, market.error);
  else console.log(audit(market, { side: "sell", quantity: "0.5" }));
}
const preview = await planOrder({
  exchange: "okx", symbol: "ETH/USDT", side: "buy",
  notionalUsd: "50", fixture: true,
});
console.log(preview.template);
```

The library also exports `getInstrument`, `instrument`, `orderTemplate`, `cancelOwned`, `caps`, `csv` and `table`. Use decimal strings for candidates. Only explicit `live: true` enables a live action.

## SDKs

The Siebly SDKs are easy to use because their typed REST methods describe each venue's request fields and handle authentication, signing and built-in order attribution. Their WebSocket clients also provide reconnect handling for streaming applications. This CLI uses REST snapshots.

| Exchange flag | npm | GitHub |
| --- | --- | --- |
| binance | [binance](https://www.npmjs.com/package/binance) | [source](https://github.com/sieblyio/binance) |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [source](https://github.com/sieblyio/bybit-api) |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [source](https://github.com/sieblyio/okx-api) |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [source](https://github.com/sieblyio/bitget-api) |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [source](https://github.com/sieblyio/gateio-api) |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [source](https://github.com/sieblyio/kucoin-api) |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [source](https://github.com/sieblyio/coinbase-api) |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [source](https://github.com/sieblyio/kraken-api) |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [source](https://github.com/sieblyio/htx-api) |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
node dist/cli.js --help
```

Offline tests intercept SDK requests, including signed orders with ephemeral test keys. Package verification requires `tar` and npm dependency access. The separate `RUN_LIVE_TESTS=1 npm run test:live` command contacts only public endpoints for BTC/USDT across the ten venues. It exits nonzero without opt-in or if a venue fails.

[MIT license](LICENSE)
