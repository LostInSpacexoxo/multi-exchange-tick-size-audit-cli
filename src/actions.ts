import {
  audit,
  type Candidate,
  type Exchange,
  InputError,
  validateCandidate,
} from "./domain.js";
import { getInstrument } from "./markets.js";
import {
  credentials,
  orderTemplate,
  submit,
  cancel,
  notice,
} from "./orders.js";
import {
  type Entry,
  caps,
  checkOrder,
  checkRisk,
  readJournal,
  withJournal,
} from "./journal.js";

interface Action {
  exchange: Exchange;
  live?: boolean;
}
export interface PlanOptions extends Action, Candidate {
  symbol: string;
  fixture?: boolean;
}
export interface CancelOptions extends Action {
  orderId: string;
}

export async function planOrder(options: PlanOptions) {
  const { exchange, symbol, live, fixture } = options;
  validateCandidate(options);
  if (!options.side || (!options.quantity && !options.notionalUsd))
    throw new InputError("Specify side and either quantity or notional USD");
  if (live === true && fixture)
    throw new InputError("Live use is forbidden with fixtures");
  if (live === true) console.error(notice);
  const keys = live === true ? credentials(exchange) : undefined;
  const result = audit(await getInstrument(exchange, symbol, fixture), options);
  checkOrder(result.notionalUsd);
  checkOrder(result.normalizedNotionalUsd);
  const template = orderTemplate(result);
  const preview = { audit: result, template, caps };
  if (!keys) return { ...preview, dryRun: true as const };
  return withJournal(async (rows, save) => {
    const time = Date.now(),
      usd = result.normalizedNotionalUsd;
    checkRisk(rows, usd, time);
    const entry: Entry = {
      time,
      usd,
      exchange,
      symbol: result.symbol,
      assetId: result.assetId,
      owner: keys.owner,
      state: "pending",
    };
    rows.push(entry);
    await save();
    try {
      const { orderId, filled } = await submit(template, keys);
      entry.orderId = orderId;
      entry.state = filled ? "filled" : "open";
      await save();
      return {
        ...preview,
        dryRun: false as const,
        orderId,
        state: entry.state,
      };
    } catch {
      throw new InputError(
        "Submission unconfirmed. Reconcile the journal and venue before retrying.",
      );
    }
  });
}

export async function cancelOwned({ exchange, orderId, live }: CancelOptions) {
  function find(rows: Entry[]) {
    const matches = rows.filter(
      (x) =>
        x.state === "open" && x.exchange === exchange && x.orderId === orderId,
    );
    if (matches.length !== 1)
      throw new InputError("Expected exactly one open owned order");
    return matches[0];
  }
  if (live !== true)
    return {
      dryRun: true,
      exchange,
      orderId,
      symbol: find(await readJournal()).symbol,
    };
  console.error(notice);
  const keys = credentials(exchange);
  return withJournal(async (rows, save) => {
    const entry = find(rows);
    if (entry.owner !== keys.owner)
      throw new InputError("Order belongs to different credentials");
    const { symbol, assetId } = entry;
    const accepted = await cancel(
      { exchange, symbol, assetId, orderId },
      keys,
    ).catch(() => false);
    if (!accepted)
      throw new InputError(
        "Cancellation unconfirmed. Order remains in journal.",
      );
    entry.state = "canceled";
    await save();
    return { dryRun: false, exchange, orderId, symbol };
  });
}
