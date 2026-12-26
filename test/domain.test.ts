import test from "node:test";
import assert from "node:assert/strict";
import { audit, instrument, hyperTick } from "../src/domain.js";
const spec = instrument("binance", "ETHUSDT", {
  tick: "0.05",
  step: "0.0025",
  min: "0.005",
  max: "1",
  minUsd: "5",
  bid: "999.95",
  ask: "1000",
});
test("exact non-power increments and half-up ties", () => {
  for (const [rounding, price, qty] of [
    ["floor", "1000", "0.005"],
    ["ceil", "1000.05", "0.0075"],
    ["nearest", "1000.05", "0.0075"],
  ] as const) {
    const r = audit(spec, { price: "1000.025", quantity: "0.00625", rounding });
    assert.deepEqual(r.violations, ["tickSize", "stepSize"]);
    assert.equal(r.normalizedPrice, price);
    assert.equal(r.normalizedQuantity, qty);
    assert.equal(r.normalizedPass, true);
  }
});
test("BBO, exact bounds and aggregate drift", () => {
  assert.equal(audit(spec, { quantity: "0.005" }).pass, true);
  const sell = audit(spec, { side: "sell", quantity: "0.005" });
  assert.equal(sell.price, "999.95");
  assert.deepEqual(sell.violations, ["minNotionalUsd"]);
  assert.deepEqual(audit(spec, { quantity: "1.0025" }).violations, [
    "maxQuantity",
  ]);
  assert.deepEqual(audit(spec, { quantity: "0.0025" }).violations, [
    "minQuantity",
    "minNotionalUsd",
  ]);
  const r = audit(spec, { notionalUsd: "6" });
  assert.equal(r.normalizedNotionalUsd, "5");
  assert.equal(r.notionalDriftBps, "-1666.666667");
  assert.equal(
    audit(spec, { price: "1000.049", notionalUsd: "5" }).normalizedQuantity,
    "0.005",
  );
});
test("no intermediate rounding of repeating quantities or long decimals", () => {
  const s = instrument("okx", "X-USDT", {
    tick: "0.01",
    step: "0.1",
    bid: "2",
    ask: "3",
  });
  assert.equal(
    audit(s, { notionalUsd: "0.8999999999999999999999999999999999" })
      .normalizedQuantity,
    "0.2",
  );
  assert.equal(
    audit(s, { price: "0.001", quantity: "1" }).normalizedPass,
    false,
  );
  assert.equal(
    audit(s, { price: "9007199254740993.019", quantity: "1" }).normalizedPrice,
    "9007199254740993.01",
  );
});
test("reject invalid inputs and unusable books", () => {
  for (const price of ["", "0", "-1", "1e3", "1.1x", "NaN", "Infinity"])
    assert.throws(() => audit(spec, { price }));
  assert.throws(() => audit(spec, { quantity: "1", notionalUsd: "1" }));
  assert.throws(() =>
    instrument("okx", "X-USDT", { tick: "1", step: "1", bid: "3", ask: "1" }),
  );
});
test("Hyperliquid perp significant figures, decimal ceiling and integer exception", () => {
  assert.equal(hyperTick("9999.9", 3), "0.1");
  assert.equal(hyperTick("1000000", 3), "1");
  assert.equal(hyperTick("0.001234", 3), "0.001");
});
test("side-specific limit quantities and small numeric SDK fields", () => {
  const s = instrument("htx", "btcusdt", {
    tick: "0.1",
    step: 1e-8,
    bid: 100,
    ask: 101,
    maxBuy: 2,
    maxSell: 1,
    max: 4,
  });
  assert.equal(s.stepSize, "0.00000001");
  assert.equal(audit(s, { quantity: "2", side: "buy" }).pass, true);
  assert.deepEqual(audit(s, { quantity: "2", side: "sell" }).violations, [
    "maxQuantity",
  ]);
});
