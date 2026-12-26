#!/usr/bin/env node
import { Command, Option } from "commander";
import {
  audit,
  exchanges,
  InputError,
  validateCandidate,
  type Candidate,
  type Exchange,
} from "./domain.js";
import { compareSpecs } from "./markets.js";
import {
  planOrder,
  cancelOwned,
  type PlanOptions,
  type CancelOptions,
} from "./actions.js";
import { csv, table } from "./format.js";
import { notice } from "./orders.js";

const cli = new Command()
  .name("multi-exchange-tick-size-audit-cli")
  .version("0.1.0")
  .description(
    "Compare instrument rules, audit precision and preview limit orders.",
  )
  .addHelpText("after", "\n" + notice + "\nExchanges: " + exchanges.join(", "));
function candidate(cmd: Command, required = false) {
  return cmd
    .option(
      "--price <decimal>",
      "limit price (default best ask for buy, bid for sell)",
    )
    .option("--quantity <decimal>", "base quantity")
    .option("--notional-usd <decimal>", "USD amount instead of base quantity")
    .addOption(
      new Option("--side <side>")
        .choices(["buy", "sell"])
        .makeOptionMandatory(required),
    )
    .addOption(
      new Option("--rounding <mode>")
        .choices(["floor", "ceil", "nearest"])
        .default("floor"),
    );
}
function market(cmd: Command) {
  return cmd
    .requiredOption("--symbol <pair>", "e.g. BTC/USDT")
    .option("--fixture", "use synthetic BTC, ETH or SOL markets offline");
}
function action(cmd: Command, required = false) {
  const venue = new Option("--exchange <name>").choices(exchanges);
  return cmd
    .addOption(
      required ? venue.makeOptionMandatory() : venue.default("binance"),
    )
    .option("--live", "send the action with configured credentials")
    .option("--json", "output JSON (default for actions)")
    .addHelpText("after", "\nDry run by default. " + notice);
}
interface ReportOptions extends Candidate {
  symbol: string;
  exchanges?: string;
  fixture?: boolean;
  json?: boolean;
  csv?: boolean;
  table?: boolean;
}
for (const name of ["audit", "compare-specs"]) {
  const auditing = name === "audit";
  const cmd = market(
    cli
      .command(name)
      .description(
        auditing
          ? "Check a candidate (default buy, USD 100) and its normalized values"
          : "Show venue rules and effective tick in basis points",
      ),
  );
  if (auditing) candidate(cmd);
  cmd
    .option("--exchanges <names>", "comma-separated venues (default all)")
    .option("--json", "output JSON")
    .option("--csv", "output CSV")
    .option("--table", "output table (default)")
    .action(async (o: ReportOptions) => {
      if ([o.csv, o.json, o.table].filter(Boolean).length > 1)
        throw new InputError("Choose one output format");
      const venues =
        o.exchanges === undefined
          ? exchanges
          : [
              ...new Set(
                o.exchanges.split(",").map((s) => s.trim().toLowerCase()),
              ),
            ];
      if (!venues.every((e): e is Exchange => exchanges.some((x) => x === e)))
        throw new InputError(
          "Unknown exchange. Choose from " + exchanges.join(", "),
        );
      validateCandidate(o);
      const specs = await compareSpecs(o.symbol, {
        exchanges: venues,
        fixture: o.fixture,
      });
      const rows = specs.map((r) =>
        auditing && !("error" in r) ? audit(r, o) : r,
      );
      console.log(
        o.json
          ? JSON.stringify(rows, null, 2)
          : o.csv
            ? csv(rows)
            : table(rows, auditing),
      );
      if (rows.some((r) => "error" in r)) process.exitCode = 1;
    });
}
action(
  candidate(
    market(
      cli
        .command("plan-order")
        .description("Prepare a normalized GTC limit order"),
    ),
    true,
  ),
).action(async (o: PlanOptions) =>
  console.log(JSON.stringify(await planOrder(o), null, 2)),
);
action(
  cli
    .command("cancel-owned")
    .description("Preview cancellation by journaled exchange order ID"),
  true,
)
  .requiredOption("--order-id <id>")
  .action(async (o: CancelOptions) =>
    console.log(JSON.stringify(await cancelOwned(o), null, 2)),
  );

try {
  await cli.parseAsync();
} catch (e) {
  console.error(
    e instanceof InputError
      ? e.message
      : "Action failed. Check market availability and local journal access.",
  );
  process.exitCode = 1;
}
