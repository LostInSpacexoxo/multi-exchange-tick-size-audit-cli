import { MainClient } from "binance";
import { RestClientV5 } from "bybit-api";
import { RestClient as OKX } from "okx-api";
import { RestClientV2 } from "bitget-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient } from "coinbase-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as HTX } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import {
  exchanges,
  increment,
  InputError,
  instrument,
  type Exchange,
  type Instrument,
} from "./domain.js";

export const network = { timeout: 12000, maxRedirects: 0 };

export function marketSymbol(exchange: Exchange, pair: string) {
  if (!/^[A-Z0-9]{1,20}\/(USD|USDC|USDT)$/.test(pair.toUpperCase()))
    throw new InputError("Expected BASE/USD, BASE/USDT or BASE/USDC");
  const [base, quote] = pair.toUpperCase().split("/");
  switch (exchange) {
    case "coinbase":
      return base + "-USD";
    case "kraken":
      return (base === "BTC" ? "XBT" : base) + "USD";
    case "hyperliquid":
      return base;
    case "gateio":
      return base + "_" + quote;
    case "okx":
    case "kucoin":
      return base + "-" + quote;
    case "htx":
      return (base + quote).toLowerCase();
    default:
      return base + quote;
  }
}

function active(available: boolean) {
  if (!available) throw new Error("Market unavailable");
}

async function fetchMarket(
  exchange: Exchange,
  symbol: string,
): Promise<Instrument> {
  const make = (rules: Parameters<typeof instrument>[2]) =>
    instrument(exchange, symbol, rules);
  switch (exchange) {
    case "binance": {
      const c = new MainClient({ disableTimeSync: true }, network);
      const [info, books] = await Promise.all([
        c.getExchangeInfo({ symbol }),
        c.getSymbolOrderBookTicker({ symbol }),
      ]);
      const s = info.symbols.find((s) => s.symbol === symbol)!;
      active(s.status === "TRADING");
      const f = s.filters,
        lot = f.find((x) => x.filterType === "LOT_SIZE")!,
        price = f.find((x) => x.filterType === "PRICE_FILTER")!;
      const n = f.find((x) => x.filterType === "NOTIONAL");
      const book = Array.isArray(books)
        ? books.find((b) => b.symbol === symbol)!
        : books;
      return make({
        tick: price.tickSize,
        step: lot.stepSize,
        min: lot.minQty,
        max: lot.maxQty,
        minUsd:
          n?.minNotional ??
          f.find((x) => x.filterType === "MIN_NOTIONAL")?.minNotional,
        maxUsd: n?.maxNotional,
        bid: book.bidPrice,
        ask: book.askPrice,
      });
    }
    case "bybit": {
      const c = new RestClientV5({}, network);
      const req = { category: "spot", symbol } as const;
      const [info, tickers] = await Promise.all([
        c.getInstrumentsInfo(req),
        c.getTickers(req),
      ]);
      const s = info.result.list.find((s) => s.symbol === symbol)!,
        t = tickers.result.list.find((t) => t.symbol === symbol)!;
      active(s.status === "Trading");
      const l = s.lotSizeFilter;
      return make({
        tick: s.priceFilter.tickSize,
        step: l.basePrecision,
        // The SDK marks spot minOrderQty obsolete. Only minOrderAmt binds.
        min: l.basePrecision,
        max: l.maxLimitOrderQty || l.maxOrderQty,
        minUsd: l.minOrderAmt,
        maxUsd: l.maxOrderAmt,
        bid: t.bid1Price,
        ask: t.ask1Price,
      });
    }
    case "okx": {
      const c = new OKX({}, network);
      const [info, tickers] = await Promise.all([
        c.getInstruments({ instType: "SPOT", instId: symbol }),
        c.getTicker({ instId: symbol }),
      ]);
      const s = info.find((x) => x.instId === symbol)!,
        t = tickers.find((x) => x.instId === symbol)!;
      active(s.state === "live");
      return make({
        tick: s.tickSz,
        step: s.lotSz,
        min: s.minSz,
        max: s.maxLmtSz,
        bid: t.bidPx,
        ask: t.askPx,
      });
    }
    case "bitget": {
      const c = new RestClientV2({}, network);
      const [info, tickers] = await Promise.all([
        c.getSpotSymbolInfo({ symbol }),
        c.getSpotTicker({ symbol }),
      ]);
      const s = info.data.find((x) => x.symbol === symbol)!,
        t = tickers.data.find((x) => x.symbol === symbol)!;
      active(s.status === "online");
      return make({
        tick: increment(s.pricePrecision),
        step: increment(s.quantityPrecision),
        min: s.minTradeAmount,
        max: s.maxTradeAmount,
        minUsd: s.minTradeUSDT,
        maxUsd: s.maxLimitOrderValue,
        bid: t.bidPr,
        ask: t.askPr,
      });
    }
    case "gateio": {
      const c = new Gate({}, network);
      const req = { currency_pair: symbol };
      const [s, tickers] = await Promise.all([
        c.getSpotCurrencyPair(req),
        c.getSpotTicker(req),
      ]);
      active(s.id === symbol && s.trade_status === "tradable");
      const t = tickers.find((x) => x.currency_pair === symbol)!;
      return make({
        tick: increment(s.precision),
        step: increment(s.amount_precision),
        min: s.min_base_amount,
        max: s.max_base_amount,
        minUsd: s.min_quote_amount,
        maxUsd: s.max_quote_amount,
        bid: t.highest_bid,
        ask: t.lowest_ask,
      });
    }
    case "kucoin": {
      const c = new Kucoin({}, network);
      const [{ data: s }, { data: t }] = await Promise.all([
        c.getSymbol({ symbol }),
        c.getTicker({ symbol }),
      ]);
      active(s.symbol === symbol && s.enableTrading);
      return make({
        tick: s.priceIncrement,
        step: s.baseIncrement,
        min: s.baseMinSize,
        max: s.baseMaxSize,
        minUsd: s.minFunds || s.quoteMinSize,
        maxUsd: s.quoteMaxSize,
        bid: t.bestBid,
        ask: t.bestAsk,
      });
    }
    case "coinbase": {
      const c = new CBAdvancedTradeClient({}, network);
      const product_id = symbol;
      const [s, { pricebook: t }] = await Promise.all([
        c.getPublicProduct({ product_id }),
        c.getPublicProductBook({ product_id, limit: 1 }),
      ]);
      active(
        s.product_id === symbol &&
          !s.trading_disabled &&
          !s.is_disabled &&
          !s.cancel_only &&
          !s.post_only,
      );
      return make({
        tick: s.price_increment || s.quote_increment,
        step: s.base_increment,
        min: s.base_min_size,
        max: s.base_max_size,
        minUsd: s.quote_min_size,
        maxUsd: s.quote_max_size,
        bid: t.bids[0].price,
        ask: t.asks[0].price,
      });
    }
    case "kraken": {
      const c = new Kraken({}, network);
      const [info, tickers] = await Promise.all([
        c.getAssetPairs({ pair: symbol }),
        c.getTicker({ pair: symbol }),
      ]);
      const s = Object.values(info.result)[0],
        t = Object.values(tickers.result)[0];
      active(s.altname === symbol && s.status === "online");
      return make({
        tick: s.tick_size || increment(s.pair_decimals),
        step: increment(s.lot_decimals),
        min: s.ordermin,
        minUsd: s.costmin,
        bid: t.b[0],
        ask: t.a[0],
      });
    }
    case "htx": {
      const c = new HTX({}, network);
      // HTX rejects the "NA" symbols sentinel. Filter the complete list locally.
      const [info, { tick: t }] = await Promise.all([
        c.getMarketSymbolsSettings(),
        c.getTicker({ symbol }),
      ]);
      const s = info.data.find((x) => x.symbol === symbol)!;
      active(s.state === "online" && s.at !== "disabled");
      return make({
        tick: increment(s.pp),
        step: increment(s.ap),
        min: s.lominoa ?? s.minoa,
        max: s.lomaxoa ?? s.maxoa,
        maxBuy: s.lomaxba,
        maxSell: s.lomaxsa,
        minUsd: s.minov,
        bid: t.bid[0],
        ask: t.ask[0],
      });
    }
    case "hyperliquid": {
      const c = new Hyperliquid({}, network);
      const [meta, t] = await Promise.all([
        c.getPerpMetadata(),
        c.getOrderBook({ coin: symbol }),
      ]);
      const assetId = meta.universe.findIndex(
        (x) => x.name === symbol && !x.isDelisted,
      );
      active(assetId >= 0 && t.coin === symbol);
      const step = increment(meta.universe[assetId].szDecimals);
      return make({
        assetId,
        tick: "1",
        step,
        min: step,
        minUsd: "10",
        bid: t.levels[0][0].px,
        ask: t.levels[1][0].px,
      });
    }
  }
}

function fixture(exchange: Exchange, symbol: string, pair: string) {
  const base = pair.toUpperCase().split("/")[0];
  const market: Record<string, [string, string, number, number]> = {
    BTC: ["59999", "60000", 5, 0],
    ETH: ["2999.9", "3000", 4, 1],
    SOL: ["149.99", "150", 2, 5],
  };
  if (!Object.hasOwn(market, base))
    throw new InputError("Fixture supports BTC, ETH and SOL");
  const [bid, ask, sz, id] = market[base];
  const profiles: Record<Exchange, [number, number, string?, string?]> = {
    binance: [2, sz, "5", "9000"],
    bybit: [2, sz + 1, "5", "100"],
    okx: [1, 8],
    bitget: [2, sz + 1, "5"],
    gateio: [1, 6, "3"],
    kucoin: [1, 8, "0.1"],
    coinbase: [2, 8, "1"],
    kraken: [1, 8, "0.5"],
    htx: [2, 6, "5"],
    hyperliquid: [0, sz, "10"],
  };
  const [p, q, minUsd, max] = profiles[exchange];
  return instrument(exchange, symbol, {
    bid,
    ask,
    tick: increment(p),
    step: increment(q),
    min: increment(sz),
    minUsd,
    max,
    assetId: exchange === "hyperliquid" ? id : undefined,
  });
}

export async function getInstrument(
  exchange: Exchange,
  pair: string,
  offline = false,
): Promise<Instrument> {
  const symbol = marketSymbol(exchange, pair);
  if (offline) return fixture(exchange, symbol, pair);
  try {
    return await fetchMarket(exchange, symbol);
  } catch {
    throw new Error("Public metadata or order book unavailable");
  }
}
export type MarketResult = Instrument | { exchange: Exchange; error: string };
export async function compareSpecs(
  pair: string,
  options: { exchanges?: readonly Exchange[]; fixture?: boolean } = {},
): Promise<MarketResult[]> {
  return Promise.all(
    (options.exchanges ?? exchanges).map(async (exchange) => {
      try {
        return await getInstrument(exchange, pair, options.fixture);
      } catch (e) {
        return {
          exchange,
          error:
            e instanceof InputError
              ? e.message
              : "Public metadata or order book unavailable",
        };
      }
    }),
  );
}
