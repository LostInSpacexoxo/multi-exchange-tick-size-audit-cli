type Row = Record<string, unknown>;
function value(cell: unknown) {
  if (Array.isArray(cell)) return cell.join("|");
  return String(cell ?? "");
}
function csvCell(cell: unknown) {
  let s = value(cell);
  if (/^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
export function csv(rows: Row[]) {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [fields, ...rows.map((row) => fields.map((k) => row[k]))]
    .map((line) => line.map(csvCell).join(","))
    .join("\r\n");
}
export function table(rows: Row[], auditing: boolean) {
  const fields: Record<string, string> = {
    exchange: "Exchange",
    symbol: "Market",
    tickSize: "Tick",
    stepSize: "Step",
    pricePrecision: "Px dp",
    quantityPrecision: "Qty dp",
    minQuantity: "Min qty",
    maxQuantity: "Max qty",
    minNotionalUsd: "Min USD",
    referencePrice: "Mid",
    tickBps: "Tick bps",
  };
  if (auditing)
    Object.assign(fields, {
      pass: "Audit",
      normalizedPrice: "Price",
      normalizedQuantity: "Quantity",
      priceDriftBps: "Px Δ bps",
      notionalDriftBps: "USD Δ bps",
      normalizedPass: "Final",
      violations: "Violations",
      normalizedViolations: "Final issues",
    });
  if (rows.some((row) => row.error)) fields.error = "Error";
  const lines = [
    Object.values(fields),
    ...rows.map((row) =>
      Object.keys(fields).map((k) =>
        typeof row[k] === "boolean"
          ? row[k]
            ? "PASS"
            : "FAIL"
          : value(row[k]) || "-",
      ),
    ),
  ];
  const widths = lines[0].map((_, i) =>
    Math.max(...lines.map((line) => line[i].length)),
  );
  return lines
    .map((line) =>
      line
        .map((s, i) => s.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
