import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { audit, exchanges, type Exchange } from "../src/domain.js";
import { getInstrument } from "../src/markets.js";
import { cancel, credentials, orderTemplate, submit } from "../src/orders.js";

nock.disableNetConnect();
const orderId = "123";
const responses: Record<Exchange, object> = {
  binance: { orderId: 123, status: "NEW" },
  bybit: { retCode: 0, result: { orderId } },
  okx: { code: "0", msg: "", data: [{ ordId: orderId, sCode: "0" }] },
  bitget: { code: "00000", data: { orderId } },
  gateio: { id: orderId, status: "open" },
  kucoin: { code: "200000", data: { orderId } },
  coinbase: { success: true, success_response: { order_id: orderId } },
  kraken: { error: [], result: { txid: [orderId] } },
  htx: { status: "ok", data: orderId },
  hyperliquid: {
    status: "ok",
    response: {
      type: "order",
      data: { statuses: [{ resting: { oid: 123 } }] },
    },
  },
};

function generateKeys(e: Exchange) {
  const p = e.toUpperCase();
  process.env[p + "_API_KEY"] = randomUUID();
  process.env[p + "_API_SECRET"] = randomBytes(32).toString("base64");
  process.env[p + "_API_PASSPHRASE"] = randomUUID();
  if (e === "coinbase")
    process.env.COINBASE_API_SECRET = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    })
      .privateKey.export({ format: "pem", type: "sec1" })
      .toString();
  if (e === "htx") process.env.HTX_ACCOUNT_ID = "1";
  if (e === "hyperliquid") {
    process.env.HYPERLIQUID_ACCOUNT_ADDRESS =
      "0x" + randomBytes(20).toString("hex");
    process.env.HYPERLIQUID_PRIVATE_KEY =
      "0x" + randomBytes(32).toString("hex");
  }
  return credentials(e);
}

for (const e of exchanges)
  test(e + " signs and preserves SDK attribution", async (t) => {
    const keys = generateKeys(e);
    const template = orderTemplate(
      audit(await getInstrument(e, "BTC/USDT", true), { quantity: "0.001" }),
    );
    let signed = false,
      attributed = false,
      referral = false;
    t.after(() => nock.cleanAll());
    nock(/.*/)
      .persist()
      .post(/.*/)
      .reply(function (path, raw) {
        const header = (name: string) => this.req.getHeader(name);
        const url = new URL(path, "https://mock.invalid");
        const data =
          typeof raw === "string"
            ? Object.fromEntries(new URLSearchParams(raw))
            : raw;
        const field = (k: string) => data[k] ?? url.searchParams.get(k);
        switch (e) {
          case "binance":
            signed = !!field("signature");
            attributed = field("newClientOrderId")?.startsWith("x-C5MUFJUJ");
            break;
          case "bybit":
            signed = !!header("x-bapi-sign");
            attributed = header("x-referer") === "bybitapinode";
            break;
          case "okx":
            signed = !!header("ok-access-sign");
            attributed = data.tag === "159881cb7207BCDE";
            break;
          case "bitget":
            signed = !!header("access-sign");
            attributed = header("x-channel-api-code") === "hbnni";
            break;
          case "gateio":
            signed = !!header("sign");
            attributed = header("x-gate-channel-id") === "gateapinode";
            break;
          case "kucoin":
            signed = !!header("kc-api-sign") && !!header("kc-api-partner-sign");
            attributed = header("kc-api-partner") === "NODESDK";
            break;
          case "coinbase":
            signed = String(header("authorization")).startsWith("Bearer ");
            attributed = data.client_order_id?.startsWith("cbnode");
            break;
          case "kraken":
            signed = !!header("api-sign");
            attributed = data.broker === "AA56 N84G TOOP ELJQ";
            break;
          case "htx":
            signed = !!field("Signature");
            attributed =
              data.channel_code === "AA8568bd0c" &&
              data["client-order-id"]?.startsWith("AA8568bd0c");
            break;
          case "hyperliquid":
            if (data.type === "maxBuilderFee") return [200, "100"];
            if (data.action?.type === "setReferrer") {
              referral = data.action.code === "SIEBLY" && !!data.signature?.r;
              return [200, { status: "ok", response: { type: "default" } }];
            }
            signed = !!data.signature?.s;
            attributed =
              data.action?.builder?.b ===
                "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2" &&
              data.action.builder.f === 100;
            break;
        }
        return [200, responses[e]];
      });
    const receipt = await submit(template, keys).catch(() => null);
    assert.equal(receipt?.orderId, orderId);
    assert.ok(signed, "missing signature");
    assert.ok(attributed, "missing attribution");
    if (e === "hyperliquid") assert.ok(referral);
  });

const canceled: Record<Exchange, object> = {
  ...responses,
  binance: { orderId: 123, status: "CANCELED" },
  gateio: { id: orderId, status: "cancelled" },
  coinbase: { results: [{ success: true, order_id: orderId }] },
  kraken: { error: [], result: { count: 1 } },
  hyperliquid: {
    status: "ok",
    response: { type: "cancel", data: { statuses: ["success"] } },
  },
};
const status: Partial<Record<Exchange, object>> = {
  bybit: {
    retCode: 0,
    result: { list: [{ orderId, orderStatus: "Cancelled" }] },
  },
  okx: { code: "0", msg: "", data: [{ ordId: orderId, state: "canceled" }] },
  bitget: { code: "00000", data: [{ orderId, status: "cancelled" }] },
  coinbase: { order: { order_id: orderId, status: "CANCELLED" } },
  htx: { status: "ok", data: { id: 123, state: "canceled" } },
};
for (const exchange of exchanges)
  test(exchange + " SDK owned order cancellation", async (t) => {
    const keys = generateKeys(exchange);
    const spec = await getInstrument(exchange, "BTC/USDT", true);
    t.after(() => nock.cleanAll());
    const method = ["gateio", "binance", "kucoin"].includes(exchange)
      ? "delete"
      : "post";
    if (exchange === "hyperliquid") {
      nock(/.*/)
        .post("/exchange", (body) => body.action.type === "cancel")
        .reply(200, canceled[exchange]);
    } else nock(/.*/)[method](/.*/).reply(200, canceled[exchange]);
    const terminal = status[exchange];
    if (terminal) nock(/.*/).get(/.*/).reply(200, terminal);
    if (exchange === "hyperliquid")
      nock(/.*/)
        .post("/exchange")
        .reply(200, { status: "ok", response: { type: "default" } });
    const ok = await cancel({ ...spec, orderId }, keys).catch(() => false);
    assert.ok(ok);
  });
test("a cancel acknowledgment alone does not release an order slot", async (t) => {
  t.after(() => nock.cleanAll());
  nock(/.*/).post(/.*/).reply(200, canceled.bybit);
  nock(/.*/)
    .get(/.*/)
    .times(3)
    .reply(200, {
      retCode: 0,
      result: { list: [{ orderId, orderStatus: "New" }] },
    });
  assert.equal(
    await cancel(
      { exchange: "bybit", symbol: "BTCUSDT", orderId },
      generateKeys("bybit"),
    ),
    false,
  );
  assert.ok(nock.isDone());
});
