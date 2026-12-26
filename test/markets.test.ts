import nock from "nock";
import test from "node:test";
import assert from "node:assert/strict";
import { compareSpecs } from "../src/markets.js";
import { exchanges } from "../src/domain.js";

nock.disableNetConnect();
const symbol = "BTCUSDT",
  instId = "BTC-USDT",
  bid = "100",
  ask = "101",
  tick = "0.05",
  step = "0.00001";
const meta = { universe: [{ name: "BTC", szDecimals: 5 }] };
function mockMarkets() {
  const responses: Record<string, object> = {
    "/api/v3/exchangeInfo": {
      symbols: [
        {
          symbol,
          status: "TRADING",
          filters: [
            {
              filterType: "LOT_SIZE",
              minQty: step,
              maxQty: "5",
              stepSize: step,
            },
            { filterType: "PRICE_FILTER", tickSize: tick },
            { filterType: "NOTIONAL", minNotional: "5" },
          ],
        },
      ],
    },
    "/api/v3/ticker/bookTicker": { symbol, bidPrice: bid, askPrice: ask },
    "/v5/market/instruments-info": {
      retCode: 0,
      result: {
        list: [
          {
            symbol,
            status: "Trading",
            priceFilter: { tickSize: tick },
            lotSizeFilter: { basePrecision: step, minOrderAmt: "5" },
          },
        ],
      },
    },
    "/v5/market/tickers": {
      retCode: 0,
      result: { list: [{ symbol, bid1Price: bid, ask1Price: ask }] },
    },
    "/api/v5/public/instruments": {
      code: "0",
      msg: "",
      data: [{ instId, state: "live", tickSz: tick, lotSz: step, minSz: step }],
    },
    "/api/v5/market/ticker": {
      code: "0",
      msg: "",
      data: [{ instId, bidPx: bid, askPx: ask }],
    },
    "/api/v2/spot/public/symbols": {
      code: "00000",
      data: [
        {
          symbol,
          status: "online",
          pricePrecision: "2",
          quantityPrecision: "5",
          minTradeUSDT: "5",
        },
      ],
    },
    "/api/v2/spot/market/tickers": {
      code: "00000",
      data: [{ symbol, bidPr: bid, askPr: ask }],
    },
    "/api/v4/spot/currency_pairs/BTC_USDT": {
      id: "BTC_USDT",
      trade_status: "tradable",
      precision: 2,
      amount_precision: 5,
      min_quote_amount: "5",
    },
    "/api/v4/spot/tickers": [
      { currency_pair: "BTC_USDT", highest_bid: bid, lowest_ask: ask },
    ],
    "/api/v2/symbols/BTC-USDT": {
      code: "200000",
      data: {
        symbol: instId,
        enableTrading: true,
        baseIncrement: step,
        priceIncrement: tick,
        minFunds: "5",
      },
    },
    "/api/v1/market/orderbook/level1": {
      code: "200000",
      data: { bestBid: bid, bestAsk: ask },
    },
    "/api/v3/brokerage/market/products/BTC-USD": {
      product_id: "BTC-USD",
      base_increment: step,
      price_increment: tick,
      quote_min_size: "5",
    },
    "/api/v3/brokerage/market/product_book": {
      pricebook: { bids: [{ price: bid }], asks: [{ price: ask }] },
    },
    "/0/public/AssetPairs": {
      error: [],
      result: {
        XXBTZUSD: {
          altname: "XBTUSD",
          status: "online",
          lot_decimals: 5,
          tick_size: tick,
          costmin: "5",
        },
      },
    },
    "/0/public/Ticker": {
      error: [],
      result: { XXBTZUSD: { b: [bid], a: [ask] } },
    },
    "/v1/settings/common/market-symbols": {
      status: "ok",
      data: [{ symbol: "btcusdt", state: "online", pp: 2, ap: 5, minov: 5 }],
    },
    "/market/detail/merged": {
      status: "ok",
      tick: { bid: [100, 1], ask: [101, 1] },
    },
  };
  for (const [path, data] of Object.entries(responses)) {
    nock(/.*/)
      .get(path)
      .query((q) => !("symbols" in q))
      .reply(200, data);
  }
  for (const [type, data] of Object.entries({
    meta,
    allPerpMetas: [meta],
    perpDexs: [null],
    spotMeta: { tokens: [], universe: [] },
    l2Book: { coin: "BTC", levels: [[{ px: bid }], [{ px: ask }]] },
  })) {
    nock(/.*/)
      .post("/info", (body) => body.type === type)
      .reply(200, data);
  }
}
test("real public SDK requests and response normalization across all venues", async () => {
  mockMarkets();
  const results = await compareSpecs("BTC/USDT");
  assert.deepEqual(
    results.filter((r) => "error" in r),
    [],
  );
  assert.equal(results.length, 10);
  for (const r of results) {
    if ("error" in r) assert.fail();
    assert.equal(r.referencePrice, "100.5");
    assert.equal(r.stepSize, step);
    assert.equal(
      r.minNotionalUsd,
      r.exchange === "okx" ? null : r.exchange === "hyperliquid" ? "10" : "5",
    );
    assert.equal(
      r.tickSize,
      r.exchange === "hyperliquid"
        ? "0.1"
        : ["htx", "bitget", "gateio"].includes(r.exchange)
          ? "0.01"
          : tick,
    );
  }
  assert.deepEqual(nock.pendingMocks(), []);
});
test("unavailable exchange is isolated and errors do not expose raw requests", async () => {
  nock(/.*/)
    .get(/exchangeInfo/)
    .reply(500, { message: "untrusted response" });
  nock(/.*/)
    .get(/bookTicker/)
    .reply(500);
  mockMarkets();
  const results = await compareSpecs("BTC/USDT", {
    exchanges: ["binance", "bybit"],
  });
  assert.deepEqual(results[0], {
    exchange: "binance",
    error: "Public metadata or order book unavailable",
  });
  assert.equal("error" in results[1], false);
  nock.cleanAll();
});
test("fixtures need no network and preserve exchange order", async () => {
  for (const base of ["BTC", "ETH", "SOL"]) {
    const results = await compareSpecs(base + "/USDT", { fixture: true });
    assert.deepEqual(
      results.map((r) => ("error" in r ? null : r.exchange)),
      exchanges,
    );
  }
});
