import Big from "big.js";

export const exchanges = [
  "binance",
  "bybit",
  "okx",
  "bitget",
  "gateio",
  "kucoin",
  "coinbase",
  "kraken",
  "htx",
  "hyperliquid",
] as const;
export type Exchange = (typeof exchanges)[number];
export type Rounding = "floor" | "ceil" | "nearest";
export interface Candidate {
  side?: "buy" | "sell";
  price?: string;
  quantity?: string;
  notionalUsd?: string;
  rounding?: Rounding;
}
export class InputError extends Error {}

// Isolate precision settings from other Big.js users in the importing process.
const Decimal = Big();
Decimal.DP = 40;
Decimal.RM = Decimal.roundHalfUp;
function positive(value: string | number) {
  // SDKs such as HTX can decode small JSON numbers in exponential notation.
  if (typeof value === "number" && Number.isFinite(value))
    value = Decimal(value).toFixed();
  if (
    !/^[0-9]{1,40}(?:\.[0-9]{1,40})?$/.test(String(value)) ||
    !Decimal(value).gt(0)
  )
    throw new InputError(
      "Expected a positive decimal (up to 40 digits on each side)",
    );
  return Decimal(value);
}
export function increment(places: number | string | undefined) {
  if (places === undefined || !/^\d{1,2}$/.test(String(places)) || +places > 40)
    throw new Error("Bad precision");
  return Decimal(10).pow(-Number(places)).toFixed();
}
export function hyperTick(price: string, szDecimals: number) {
  return increment(
    Math.max(0, Math.min(6 - szDecimals, 4 - positive(price).e)),
  );
}
function places(n: Big) {
  return n.toFixed().split(".")[1]?.length ?? 0;
}
function bps(delta: Big, base: Big) {
  return delta.times(10000).div(base).round(6).toFixed();
}
type Amount = string | number;
interface Rules {
  tick: Amount;
  step: Amount;
  bid: Amount;
  ask: Amount;
  min?: Amount;
  max?: Amount;
  maxBuy?: Amount;
  maxSell?: Amount;
  minUsd?: Amount;
  maxUsd?: Amount;
  assetId?: number;
}
function limit(n?: Amount) {
  if (n === undefined || n === "" || Decimal(n).eq(0)) return null;
  return positive(n).toFixed();
}
export function instrument(exchange: Exchange, symbol: string, rules: Rules) {
  const bid = positive(rules.bid),
    ask = positive(rules.ask),
    mid = bid.plus(ask).times("0.5");
  if (bid.gt(ask)) throw new Error("Crossed book");
  const step = positive(rules.step);
  const tick = positive(
    exchange === "hyperliquid"
      ? hyperTick(mid.toFixed(), places(step))
      : rules.tick,
  );
  return {
    exchange,
    symbol,
    market:
      exchange === "hyperliquid" ? ("perpetual" as const) : ("spot" as const),
    assetId: rules.assetId,
    bid: bid.toFixed(),
    ask: ask.toFixed(),
    referencePrice: mid.toFixed(),
    tickSize: tick.toFixed(),
    stepSize: step.toFixed(),
    pricePrecision: places(tick),
    quantityPrecision: places(step),
    minQuantity: limit(rules.min),
    maxQuantity: limit(rules.max),
    maxBuyQuantity: limit(rules.maxBuy),
    maxSellQuantity: limit(rules.maxSell),
    minNotionalUsd: limit(rules.minUsd),
    maxNotionalUsd: limit(rules.maxUsd),
    tickBps: bps(tick, mid),
  };
}
export type Instrument = ReturnType<typeof instrument>;
export function validateCandidate(c: Candidate) {
  if (c.quantity !== undefined && c.notionalUsd !== undefined)
    throw new InputError("Choose quantity or notional USD");
  for (const v of [c.price, c.quantity, c.notionalUsd])
    if (v !== undefined) positive(v);
  if (
    !["buy", "sell"].includes(c.side ?? "buy") ||
    !["floor", "ceil", "nearest"].includes(c.rounding ?? "floor")
  )
    throw new InputError("Invalid side or rounding");
}

// Round a ratio by its exact remainder. Division of a repeating decimal is
// used only for display, never to decide whether to move to the next lot.
function snap(value: Big, grid: Big, mode: Rounding) {
  const remainder = value.mod(grid);
  const lower = value.minus(remainder);
  return remainder.gt(0) &&
    (mode === "ceil" || (mode === "nearest" && remainder.times(2).gte(grid)))
    ? lower.plus(grid)
    : lower;
}
export function audit(spec: Instrument, c: Candidate = {}) {
  validateCandidate(c);
  const { side = "buy", rounding = "floor" } = c;
  const price = positive(c.price ?? (side === "buy" ? spec.ask : spec.bid));
  const tick = positive(
    spec.exchange === "hyperliquid"
      ? hyperTick(price.toFixed(), spec.quantityPrecision)
      : spec.tickSize,
  );
  const step = positive(spec.stepSize);
  const normalizedPrice = snap(price, tick, rounding);
  const quantity = c.quantity === undefined ? null : positive(c.quantity);
  const usd = quantity
    ? quantity.times(price)
    : positive(c.notionalUsd ?? "100");
  const normalizedQuantity = quantity
    ? snap(quantity, step, rounding)
    : normalizedPrice.eq(0)
      ? Decimal(0)
      : snap(usd, normalizedPrice.times(step), rounding).div(normalizedPrice);
  const normalizedUsd = normalizedPrice.times(normalizedQuantity);
  const sideMax = side === "buy" ? spec.maxBuyQuantity : spec.maxSellQuantity;
  const maxQuantity =
    sideMax && (!spec.maxQuantity || Decimal(sideMax).lt(spec.maxQuantity))
      ? sideMax
      : spec.maxQuantity;
  function violations(p: Big, total: Big) {
    const errors: string[] = [];
    if (!p.gt(0)) errors.push("zeroPrice");
    if (!total.gt(0)) errors.push("zeroQuantity");
    if (!p.mod(tick).eq(0)) errors.push("tickSize");
    if (p.gt(0) && !total.mod(p.times(step)).eq(0)) errors.push("stepSize");
    if (spec.minQuantity && total.lt(p.times(spec.minQuantity)))
      errors.push("minQuantity");
    if (maxQuantity && total.gt(p.times(maxQuantity)))
      errors.push("maxQuantity");
    if (spec.minNotionalUsd && total.lt(spec.minNotionalUsd))
      errors.push("minNotionalUsd");
    if (spec.maxNotionalUsd && total.gt(spec.maxNotionalUsd))
      errors.push("maxNotionalUsd");
    return errors;
  }
  const original = violations(price, usd),
    normalized = violations(normalizedPrice, normalizedUsd);
  return {
    ...spec,
    maxQuantity,
    tickSize: tick.toFixed(),
    pricePrecision: places(tick),
    tickBps: bps(tick, Decimal(spec.referencePrice)),
    side,
    rounding,
    price: price.toFixed(),
    quantity: (quantity ?? usd.div(price)).toFixed(),
    notionalUsd: usd.toFixed(),
    pass: !original.length,
    violations: original,
    normalizedPrice: normalizedPrice.toFixed(),
    normalizedQuantity: normalizedQuantity.toFixed(),
    normalizedNotionalUsd: normalizedUsd.toFixed(),
    normalizedPass: !normalized.length,
    normalizedViolations: normalized,
    priceDriftBps: bps(normalizedPrice.minus(price), price),
    quantityDriftBps: bps(normalizedQuantity.times(price).minus(usd), usd),
    notionalDriftBps: bps(normalizedUsd.minus(usd), usd),
  };
}
export type Audit = ReturnType<typeof audit>;
