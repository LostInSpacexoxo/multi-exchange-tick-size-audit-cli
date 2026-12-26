import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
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
import { type Audit, type Exchange, InputError } from "./domain.js";
import { network } from "./markets.js";

export const notice =
  "Hyperliquid SDK attempts SIEBLY referral and may request builder approval from a main wallet. Approved orders include a 0.1% builder fee.";

export function orderTemplate(a: Audit) {
  if (!a.normalizedPass)
    throw new InputError(
      "Normalized order violates: " + a.normalizedViolations.join(", "),
    );
  const {
    exchange,
    symbol,
    normalizedQuantity: size,
    normalizedPrice: price,
    side,
  } = a;
  const upper = side === "buy" ? "BUY" : "SELL";
  switch (exchange) {
    case "binance":
      return {
        exchange,
        method: "submitNewOrder",
        payload: {
          symbol,
          side: upper,
          type: "LIMIT",
          quantity: size,
          price,
          timeInForce: "GTC",
        },
      } as const;
    case "bybit":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          category: "spot",
          symbol,
          side: side === "buy" ? "Buy" : "Sell",
          orderType: "Limit",
          qty: size,
          price,
          timeInForce: "GTC",
        },
      } as const;
    case "okx":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          instId: symbol,
          tdMode: "cash",
          side,
          ordType: "limit",
          sz: size,
          px: price,
        },
      } as const;
    case "bitget":
      return {
        exchange,
        method: "spotSubmitOrder",
        payload: {
          symbol,
          side,
          orderType: "limit",
          force: "gtc",
          price,
          size,
        },
      } as const;
    case "gateio":
      return {
        exchange,
        method: "submitSpotOrder",
        payload: {
          currency_pair: symbol,
          account: "spot",
          side,
          type: "limit",
          amount: size,
          price,
          time_in_force: "gtc",
        },
      } as const;
    case "kucoin":
      return {
        exchange,
        method: "submitHFOrder",
        payload: {
          symbol,
          type: "limit",
          clientOid: randomUUID(),
          side,
          price,
          size,
          timeInForce: "GTC",
        },
      } as const;
    case "coinbase":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          product_id: symbol,
          side: upper,
          order_configuration: {
            limit_limit_gtc: {
              base_size: size,
              limit_price: price,
              post_only: false,
            },
          },
        },
      } as const;
    case "kraken":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          pair: symbol,
          type: side,
          ordertype: "limit",
          volume: size,
          price,
        },
      } as const;
    case "htx":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          "account-id": "${HTX_ACCOUNT_ID}",
          symbol,
          type: side === "buy" ? "buy-limit" : "sell-limit",
          amount: size,
          price,
        },
      } as const;
    case "hyperliquid": {
      if (a.assetId === undefined) throw new InputError("Missing asset ID");
      const orders = [
        {
          a: a.assetId,
          b: side === "buy",
          p: price,
          s: size,
          r: false,
          t: { limit: { tif: "Gtc" as const } },
        },
      ];
      return {
        exchange,
        method: "submitOrder",
        payload: { orders, grouping: "na" },
      } as const;
    }
  }
}
export type Template = ReturnType<typeof orderTemplate>;

export function credentials(exchange: Exchange) {
  if (
    Object.keys(process.env).some(
      (k) => /TRACE$|^NODE_DEBUG$/.test(k) && process.env[k],
    )
  )
    throw new InputError("Disable request tracing before live use");
  const read = (suffix: string) => {
    const name = exchange.toUpperCase() + "_" + suffix;
    const v = process.env[name];
    if (!v?.trim()) throw new InputError("Missing " + name);
    return v;
  };
  const hyper = exchange === "hyperliquid";
  const apiKey = hyper ? read("ACCOUNT_ADDRESS") : read("API_KEY");
  const apiSecret = hyper
    ? read("PRIVATE_KEY")
    : read("API_SECRET").replaceAll("\\n", "\n");
  const apiPass = ["okx", "bitget", "kucoin"].includes(exchange)
    ? read("API_PASSPHRASE")
    : undefined;
  const accountId = exchange === "htx" ? read("ACCOUNT_ID") : undefined;
  const owner = createHash("sha256")
    .update(
      JSON.stringify([exchange, apiKey, accountId, hyper ? apiSecret : null]),
    )
    .digest("hex");
  return { apiKey, apiSecret, apiPass, accountId, owner };
}
type Keys = ReturnType<typeof credentials>;
function clients({ apiKey, apiSecret, apiPass }: Keys) {
  const keys = { apiKey, apiSecret };
  return {
    binance: () =>
      new MainClient(
        { api_key: apiKey, api_secret: apiSecret, disableTimeSync: true },
        network,
      ),
    bybit: () => new RestClientV5({ key: apiKey, secret: apiSecret }, network),
    okx: () => new OKX({ ...keys, apiPass }, network),
    bitget: () => new RestClientV2({ ...keys, apiPass }, network),
    gateio: () => new Gate(keys, network),
    kucoin: () => new Kucoin({ ...keys, apiPassphrase: apiPass }, network),
    coinbase: () => new CBAdvancedTradeClient(keys, network),
    kraken: () => new Kraken(keys, network),
    htx: () => new HTX(keys, network),
    hyperliquid: () =>
      new Hyperliquid(
        { privateKey: apiSecret, accountAddress: apiKey },
        network,
      ),
  };
}

function receipt(id: unknown, filled = false) {
  if (typeof id === "number" && !Number.isSafeInteger(id))
    throw new Error("Unsafe order ID");
  if (
    (typeof id !== "string" && typeof id !== "number") ||
    !/^[-A-Za-z0-9_]{1,128}$/.test(String(id))
  )
    throw new Error("Missing order ID");
  return { orderId: String(id), filled };
}
export async function submit(t: Template, keys: Keys) {
  const c = clients(keys);
  switch (t.exchange) {
    case "binance": {
      const r = await c.binance().submitNewOrder({ ...t.payload });
      return receipt(r.orderId, r.status === "FILLED");
    }
    case "bybit": {
      const r = await c.bybit().submitOrder({ ...t.payload });
      return receipt(r.retCode === 0 && r.result.orderId);
    }
    case "okx": {
      const [r] = await c.okx().submitOrder({ ...t.payload });
      return receipt(r.sCode === "0" && r.ordId);
    }
    case "bitget": {
      const r = await c.bitget().spotSubmitOrder({ ...t.payload });
      return receipt(r.code === "00000" && r.data.orderId);
    }
    case "gateio": {
      const r = await c.gateio().submitSpotOrder({ ...t.payload });
      return receipt(r.id, r.status === "closed");
    }
    case "kucoin": {
      const r = await c.kucoin().submitHFOrder({ ...t.payload });
      return receipt(r.code === "200000" && r.data.orderId);
    }
    case "coinbase": {
      const r = await c.coinbase().submitOrder({ ...t.payload });
      return receipt(r.success && r.success_response?.order_id);
    }
    case "kraken": {
      const r = await c.kraken().submitOrder({ ...t.payload });
      return receipt(!r.error.length && r.result.txid[0]);
    }
    case "htx": {
      const r = await c
        .htx()
        .submitOrder({ ...t.payload, "account-id": keys.accountId! });
      return receipt(r.status === "ok" && r.data);
    }
    case "hyperliquid": {
      const r = await c.hyperliquid().submitOrder(t.payload);
      if (r.status === "ok") {
        const s = r.response.data.statuses[0];
        if ("resting" in s) return receipt(s.resting.oid);
        if ("filled" in s) return receipt(s.filled.oid, true);
      }
      throw new Error("Order not confirmed");
    }
  }
}

export interface Owned {
  exchange: Exchange;
  symbol: string;
  orderId: string;
  assetId?: number;
}
// Some venues acknowledge a request before the matching engine cancels.
// Keep the slot occupied unless the order reaches a terminal cancel state.
async function confirmed(check: () => Promise<boolean>) {
  for (const wait of [0, 250, 750]) {
    if (wait) await delay(wait);
    if (await check()) return true;
  }
  return false;
}
export async function cancel(
  { exchange, symbol, orderId, assetId }: Owned,
  keys: Keys,
): Promise<boolean> {
  const c = clients(keys);
  switch (exchange) {
    case "binance": {
      const r = await c.binance().cancelOrder({ symbol, orderId });
      return r.status === "CANCELED" && String(r.orderId) === orderId;
    }
    case "bybit": {
      const client = c.bybit();
      const req = { category: "spot", symbol, orderId } as const;
      const r = await client.cancelOrder(req);
      if (r.retCode !== 0 || r.result.orderId !== orderId) return false;
      return confirmed(async () => {
        const history = await client.getHistoricOrders(req);
        return (
          history.retCode === 0 &&
          history.result.list.some(
            (x) =>
              x.orderId === orderId &&
              ["Cancelled", "PartiallyFilledCanceled"].includes(x.orderStatus),
          )
        );
      });
    }
    case "okx": {
      const client = c.okx();
      const req = { instId: symbol, ordId: orderId };
      const [r] = await client.cancelOrder(req);
      if (r.sCode !== "0" || r.ordId !== orderId) return false;
      return confirmed(async () =>
        (await client.getOrderDetails(req)).some(
          (x) => x.ordId === orderId && x.state === "canceled",
        ),
      );
    }
    case "bitget": {
      const client = c.bitget();
      const r = await client.spotCancelOrder({ symbol, orderId });
      if (r.code !== "00000" || r.data.orderId !== orderId) return false;
      return confirmed(async () =>
        (await client.getSpotOrder({ orderId })).data.some(
          (x) =>
            x.orderId === orderId &&
            ["cancelled", "canceled"].includes(x.status),
        ),
      );
    }
    case "gateio": {
      const r = await c
        .gateio()
        .cancelSpotOrder({ order_id: orderId, currency_pair: symbol });
      return r.id === orderId && r.status === "cancelled";
    }
    case "kucoin": {
      const r = await c.kucoin().cancelHFOrderSync({ orderId, symbol });
      return r.code === "200000" && r.data.orderId === orderId;
    }
    case "coinbase": {
      const client = c.coinbase();
      const r = await client.cancelOrders({ order_ids: [orderId] });
      if (!r.results.some((x) => x.success && x.order_id === orderId))
        return false;
      return confirmed(async () => {
        const { order } = await client.getOrder({ order_id: orderId });
        return order.order_id === orderId && order.status === "CANCELLED";
      });
    }
    case "kraken": {
      const r = await c.kraken().cancelOrder({ txid: orderId });
      return !r.error.length && r.result.count === 1 && !r.result.pending;
    }
    case "htx": {
      const client = c.htx();
      const r = await client.cancelOrderById({ orderId, symbol });
      if (r.status !== "ok" || String(r.data) !== orderId) return false;
      return confirmed(async () => {
        const { data } = await client.getOrder({ orderId });
        return (
          String(data.id) === orderId &&
          ["partial-canceled", "canceled"].includes(data.state)
        );
      });
    }
    case "hyperliquid": {
      if (assetId === undefined || !Number.isSafeInteger(+orderId))
        return false;
      const r = await c
        .hyperliquid()
        .cancelOrders({ cancels: [{ a: assetId, o: +orderId }] });
      return r.status === "ok" && r.response.data.statuses[0] === "success";
    }
  }
}
