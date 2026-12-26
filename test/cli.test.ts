import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { csv } from "../src/format.js";

function run(...args: string[]) {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...args],
    { encoding: "utf8", env: { PATH: process.env.PATH }, timeout: 12000 },
  );
  assert.ifError(result.error);
  return result;
}
const fixture = ["--symbol", "BTC/USDT", "--fixture"];
test("CLI reports every venue and selects subsets in order", () => {
  const all = run("compare-specs", ...fixture, "--json");
  assert.equal(all.status, 0, all.stderr);
  assert.equal(JSON.parse(all.stdout).length, 10);
  const some = run(
    "audit",
    ...fixture,
    "--exchanges",
    "kraken,binance",
    "--table",
    "--price",
    "60000.123",
    "--quantity",
    "0.000831",
  );
  assert.equal(some.status, 0, some.stderr);
  assert.match(
    some.stdout,
    /kraken.*FAIL.*PASS.*tickSize +-\nbinance.*60000\.12.*tickSize\|stepSize/,
  );
  const data = run(
    "audit",
    ...fixture,
    "--csv",
    "--side",
    "sell",
    "--notional-usd",
    "50",
    "--rounding",
    "nearest",
  );
  assert.equal(data.status, 0, data.stderr);
  assert.equal(data.stdout.trim().split("\r\n").length, 11);
  assert.match(data.stdout, /sell,nearest,59999/);
});
test("CSV escapes headers, special characters, formulas and leading whitespace", () => {
  const output = csv([
    {
      "=x": "  =1+1",
      b: "+1",
      c: "-2",
      d: "@sum",
      e: "\tdata",
      f: "\rline",
      g: 'a,"b"\nc',
    },
  ]);
  assert.equal(
    output,
    `'=x,b,c,d,e,f,g\r\n'  =1+1,'+1,'-2,'@sum,'\tdata,"'\rline","a,""b""\nc"`,
  );
});
test("CLI rejects conflicting inputs and unknown exchanges", () => {
  for (const args of [
    ["--quantity", "1", "--notional-usd", "1"],
    ["--exchanges", "bad"],
    ["--json", "--table"],
  ]) {
    assert.equal(run("audit", ...fixture, ...args).status, 1);
  }
});
test("CLI previews exact SDK payload and refuses unsafe writes", () => {
  const cmd = ["plan-order", "--side", "buy", "--notional-usd", "50"];
  const r = run(...cmd, ...fixture);
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.template.payload, {
    symbol: "BTCUSDT",
    side: "BUY",
    type: "LIMIT",
    quantity: "0.00083",
    price: "60000",
    timeInForce: "GTC",
  });
  assert.equal(run(...cmd, ...fixture, "--live").status, 1);
  const missing = run(...cmd, "--symbol", "BTC/USDT", "--live");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /SIEBLY.*0\.1%/);
  assert.match(missing.stderr, /BINANCE_API_KEY/);
});
