import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import Big from "big.js";
import { InputError, exchanges } from "./domain.js";
import type { Owned } from "./orders.js";

export const caps = Object.freeze({
  orderUsd: 100,
  sessionUsd: 250,
  dayUsd: 500,
  openOrders: 3,
});

export interface Entry extends Omit<Owned, "orderId"> {
  orderId?: string;
  owner: string;
  time: number;
  usd: string;
  state: "pending" | "open" | "filled" | "canceled";
}
export function checkOrder(usd: string) {
  if (!Big(usd).gt(0) || Big(usd).gt(caps.orderUsd))
    throw new InputError("Per-order USD cap exceeded");
}
export function checkRisk(entries: Entry[], usd: string, now: number) {
  checkOrder(usd);
  const gross = (since: number) =>
    entries
      .filter((x) => x.time >= since)
      .reduce((sum, x) => sum.plus(x.usd), Big(usd));
  if (gross(now - 3600000).gt(caps.sessionUsd))
    throw new InputError("Rolling hour USD cap exceeded");
  if (gross(now - 86400000).gt(caps.dayUsd))
    throw new InputError("Rolling day USD cap exceeded");
  if (
    entries.filter((x) => x.state === "pending" || x.state === "open").length >=
    caps.openOrders
  )
    throw new InputError("Open order cap reached");
}
function directory() {
  return join(homedir(), ".multi-exchange-tick-size-audit");
}
export async function readJournal(): Promise<Entry[]> {
  let data;
  try {
    data = await readFile(join(directory(), "orders.json"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new InputError("Cannot read journal");
  }
  try {
    const rows: Entry[] = JSON.parse(data);
    if (
      Array.isArray(rows) &&
      rows.every(
        (x) =>
          exchanges.includes(x.exchange) &&
          typeof x.symbol === "string" &&
          /^[a-zA-Z0-9_-]+$/.test(x.symbol) &&
          Number.isSafeInteger(x.time) &&
          x.time > 0 &&
          typeof x.usd === "string" &&
          /^\d+(\.\d+)?$/.test(x.usd) &&
          Big(x.usd).gt(0) &&
          /^[a-f0-9]{64}$/.test(x.owner) &&
          (x.exchange !== "hyperliquid" ||
            (Number.isSafeInteger(x.assetId) && x.assetId! >= 0)) &&
          (x.state === "pending"
            ? x.orderId === undefined
            : ["open", "filled", "canceled"].includes(x.state) &&
              typeof x.orderId === "string" &&
              /^[-a-zA-Z0-9_]{1,128}$/.test(x.orderId)),
      )
    )
      return rows;
  } catch {
    /* Unreadable state cannot be treated as an empty account. */
  }
  throw new InputError(
    "Invalid journal. Reconcile local orders before continuing.",
  );
}

// Hold one cross-process lock through the exchange response. Never expire a
// lock automatically: a slow or interrupted submit may already be on the book.
export async function withJournal<T>(
  act: (rows: Entry[], save: () => Promise<void>) => Promise<T>,
) {
  const dir = directory(),
    lock = join(dir, "lock");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch {
    throw new InputError(
      "Journal locked or unavailable. Check pending orders before retrying.",
    );
  }
  try {
    const rows = await readJournal();
    async function save() {
      const tmp = join(dir, randomUUID() + ".tmp");
      const f = await open(tmp, "wx", 0o600);
      try {
        await f.writeFile(JSON.stringify(rows, null, 2) + "\n");
        await f.sync();
      } finally {
        await f.close();
      }
      await rename(tmp, join(dir, "orders.json"));
      if (process.platform !== "win32") {
        const folder = await open(dir, "r");
        try {
          await folder.sync();
        } finally {
          await folder.close();
        }
      }
    }
    return await act(rows, save);
  } finally {
    await rmdir(lock);
  }
}
