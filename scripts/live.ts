import { compareSpecs } from "../src/markets.js";
if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error(
    "Public network test disabled. Set RUN_LIVE_TESTS=1 to opt in.",
  );
  process.exitCode = 1;
} else {
  for (const r of await compareSpecs("BTC/USDT")) {
    if ("error" in r) {
      console.error(r.exchange, "FAIL", r.error);
      process.exitCode = 1;
    } else
      console.log(
        r.exchange,
        "PASS",
        r.symbol,
        "bid",
        r.bid,
        "ask",
        r.ask,
        "tick",
        r.tickSize,
        "step",
        r.stepSize,
      );
  }
}
