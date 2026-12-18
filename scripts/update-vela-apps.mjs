// Refresh the packaged app launcher from a checkout of the Proairetos app.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const checkout = process.argv[2];
if (!checkout) throw new Error("Usage: node scripts/update-vela-apps.mjs /path/to/Proairetos [--check]");

const { APPS } = await import(pathToFileURL(resolve(checkout, "src/core/apps/manifest.ts")).href);
const apps = APPS.filter(app => app.status === "main" || app.status === "active");
for (const { id, urls: { href } } of apps) {
  if (!/^[a-z0-9-]+$/.test(id) || !/^\/(?:[a-z0-9-]+\/)*$/.test(href)) {
    throw new Error(`Unexpected Vela app id or path: ${id} (${href})`);
  }
}
const rows = apps.map(({ id, name, urls, line }) => `    ${JSON.stringify({ id, name, path: urls.href, line })},`);
const source = new URL("./vela-native.js", import.meta.url);
const before = readFileSync(source, "utf8");
const region = /(?<=  \/\/ BEGIN GENERATED APPS\n)[\s\S]*?(?=  \/\/ END GENERATED APPS)/;
if (!region.test(before)) throw new Error("Vela app catalog markers are missing");
const next = before.replace(region, () => `  const PROAIRETOS_APPS = [\n${rows.join("\n")}\n  ];\n`);
if (next !== before) {
  if (process.argv.includes("--check")) throw new Error("Vela's packaged app catalog is out of date");
  writeFileSync(source, next);
}
