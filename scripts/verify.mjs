import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const name = "multi-exchange-tick-size-audit-cli";
const cwd = mkdtempSync(join(tmpdir(), "tick-package-"));
const run = (file, args) =>
  execFileSync(file, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
try {
  execFileSync("npm", ["pack", "--pack-destination", cwd], {
    stdio: "inherit",
  });
  const archive = name + "-0.1.0.tgz";
  const files = run("tar", ["-tzf", archive]).trim().split("\n");
  for (const file of files) {
    assert.match(
      file,
      /^package\/(?:README\.md|LICENSE|package\.json|dist\/(?:index|domain|markets|orders|journal|actions|cli|format)\.(?:js|d\.ts))$/,
    );
    const content = run("tar", ["-xOzf", archive, file]);
    const forbidden =
      /\/(workspace|home\/box)\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|npm_|AKIA)[a-zA-Z0-9_]{16,}|(?:api[_-]?(?:secret|key)|private[_-]?key|password|passphrase|token)["']?\s*[:=]\s*["'][^"']{6,}["']|node:test|from ["']nock["']/i;
    assert.ok(
      !forbidden.test(content),
      "Unexpected sensitive or test content in " + file,
    );
  }
  for (const file of ["LICENSE", "README.md", "dist/index.d.ts"])
    assert.ok(files.includes("package/" + file));
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "./" + archive,
  ]);
  const cli = join(cwd, "node_modules", ".bin", name);
  assert.match(run(cli, ["--help"]), /compare-specs/);
  const output = run(cli, [
    "audit",
    "--fixture",
    "--symbol",
    "BTC/USDT",
    "--json",
  ]);
  assert.equal(JSON.parse(output).length, 10);
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `import {audit,compareSpecs} from '${name}'; if(typeof audit!=='function'||typeof compareSpecs!=='function')process.exit(1)`,
  ]);
  writeFileSync(
    join(cwd, "consumer.ts"),
    `
 import { audit, getInstrument, planOrder, type Audit, type Exchange, type Template } from '${name}';
 const exchange:Exchange='binance'
 const result:Audit=audit(await getInstrument(exchange,'BTC/USDT',true),{quantity:'1'})
 const template:Template=(await planOrder({exchange,symbol:'BTC/USDT',side:'buy',fixture:true,notionalUsd:'50'})).template
 if(template.exchange==='binance'){const amount:string=template.payload.quantity}
 // @ts-expect-error reject unsupported venues
 const bad:Exchange='other'
 `,
  );
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "consumer.ts",
  ]);
  console.log(
    "PASS tarball contents, clean install, CLI, ESM and declarations",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
