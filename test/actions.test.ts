import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nock from "nock";
import { planOrder, cancelOwned } from "../src/actions.js";
import {
  checkRisk,
  readJournal,
  withJournal,
  type Entry,
} from "../src/journal.js";
import { exchanges } from "../src/domain.js";

nock.disableNetConnect();
const input = {
  exchange: "binance",
  symbol: "BTC/USDT",
  side: "buy",
  notionalUsd: "50",
} as const;
const cancel = { exchange: "binance", orderId: "123" } as const;
test("preview needs no keys, enforces caps, refuses fixture submissions", async () => {
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(
    planOrder({ ...input, side: "sell", price: "1", fixture: true }),
    /cap/,
  );
  for (const exchange of exchanges) {
    const r = await planOrder({ ...input, exchange, fixture: true });
    assert.equal(r.dryRun, true);
    assert.equal(r.template.exchange, exchange);
    assert.ok(r.audit.normalizedPass);
  }
  await assert.rejects(
    planOrder({ ...input, live: true, fixture: true }),
    /fixture/,
  );
  await assert.rejects(planOrder({ ...input, live: true }), /BINANCE_API_KEY/);
  await assert.rejects(
    planOrder({ ...input, fixture: true, notionalUsd: "101" }),
    /cap/,
  );
  await assert.rejects(
    planOrder({
      ...input,
      fixture: true,
      notionalUsd: "100",
      rounding: "ceil",
    }),
    /cap/,
  );
  await assert.rejects(
    planOrder({ ...input, fixture: true, notionalUsd: "3" }),
    /minNotional/,
  );
});
test("risk counts filled and cancelled turnover, and unresolved slots", () => {
  const now = Date.now(),
    hour = 3600000;
  const entry: Entry = {
    time: now,
    exchange: "binance",
    symbol: "BTCUSDT",
    usd: "100",
    state: "pending",
    owner: "",
  };
  checkRisk([entry, entry], "50", now);
  assert.throws(() => checkRisk([entry, entry], "50.01", now), /hour/);
  const earlier = { ...entry, time: now - 2 * hour };
  assert.throws(
    () => checkRisk([earlier, earlier, earlier], "10", now),
    /Open/,
  );
  const filled = { ...earlier, state: "filled" as const };
  const canceled = { ...earlier, state: "canceled" as const };
  assert.throws(
    () => checkRisk([filled, filled, filled, filled, canceled], "10", now),
    /day/,
  );
  checkRisk([filled, filled, filled, filled, canceled], "10", now + 24 * hour);
});

function market() {
  const symbol = "BTCUSDT";
  nock(/.*/)
    .get(/exchangeInfo/)
    .reply(200, {
      symbols: [
        {
          symbol,
          status: "TRADING",
          filters: [
            { filterType: "LOT_SIZE", stepSize: "0.00001" },
            { filterType: "PRICE_FILTER", tickSize: "0.01" },
          ],
        },
      ],
    });
  nock(/.*/)
    .get(/bookTicker/)
    .reply(200, { symbol, bidPrice: "59999", askPrice: "60000" });
}
test("durable reservation, ownership checks, successful cancel and ambiguous errors", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tick-"));
  process.env.HOME = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, ".multi-exchange-tick-size-audit", "orders.json");
  const key = randomUUID();
  process.env.BINANCE_API_KEY = key;
  process.env.BINANCE_API_SECRET = randomUUID();
  await withJournal(async () => {
    await assert.rejects(
      withJournal(async () => {}),
      /locked/,
    );
  });
  await assert.rejects(cancelOwned(cancel), /open owned/);
  market();
  let pending = false;
  nock(/.*/)
    .post(/order/)
    .reply(200, async () => {
      pending = (await readJournal())[0]?.state === "pending";
      return { status: "NEW", orderId: 123 };
    });
  const result = await planOrder({ ...input, live: true });
  assert.equal(pending, true);
  assert.equal(result.dryRun, false);
  assert.equal((await readJournal())[0].orderId, "123");
  const saved = await readFile(file, "utf8");
  assert.ok(
    !saved.includes(key) && !saved.includes(process.env.BINANCE_API_SECRET),
  );
  assert.equal((await cancelOwned(cancel)).dryRun, true);
  process.env.BINANCE_API_KEY = randomUUID();
  await assert.rejects(
    cancelOwned({ ...cancel, live: true }),
    /different credentials/,
  );
  process.env.BINANCE_API_KEY = key;
  nock(/.*/).delete(/order/).reply(400, {});
  await assert.rejects(cancelOwned({ ...cancel, live: true }), /unconfirmed/);
  nock(/.*/).delete(/order/).reply(200, { status: "CANCELED", orderId: 123 });
  await cancelOwned({ ...cancel, live: true });
  await assert.rejects(cancelOwned({ ...cancel, live: true }), /open owned/);
  market();
  nock(/.*/).post(/order/).reply(500, { message: key });
  await assert.rejects(
    planOrder({ ...input, live: true }),
    /^Error: Submission unconfirmed\. Reconcile the journal and venue before retrying\.$/,
  );
  assert.deepEqual(
    (await readJournal()).map((x) => x.state),
    ["canceled", "pending"],
  );
  assert.ok(nock.isDone());
  await writeFile(file, "[{}]");
  await assert.rejects(readJournal(), /Invalid journal/);
});
