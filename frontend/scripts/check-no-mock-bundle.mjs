// Fails when mock adapter code is present in a production build (run after `npm run build`).
// With --expect-mock it inspects the e2e build (.next-e2e) and fails when the mock is MISSING,
// which proves the e2e target really contains the adapter it is supposed to test.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const NEEDLES = ["demo-password", "__bmzMock", "admin@bookmyzone.test", "membership-eval"];
const expectMock = process.argv.includes("--expect-mock");
// --dir=<distDir> checks another real adapter build, for example .next-fullstack.
const dirArg = process.argv.find((a) => a.startsWith("--dir="));
const root = dirArg ? dirArg.slice(6) : expectMock ? ".next-e2e" : ".next";
const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.js$/.test(name)) {
      const text = readFileSync(p, "utf8");
      for (const n of NEEDLES) if (text.includes(n)) hits.push(`${p}: ${n}`);
    }
  }
}
for (const d of [`${root}/static`, `${root}/server`]) walk(d);
if (expectMock) {
  const found = new Set(hits.map((h) => h.split(": ").pop()));
  // "membership-eval" is only a module path, which minification removes; the other markers are string data.
  const missing = NEEDLES.filter((n) => n !== "membership-eval").filter((n) => !found.has(n));
  if (missing.length) {
    console.error(`e2e build is missing mock markers: ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log("check-no-mock-bundle: e2e build contains the mock adapter, as expected");
  process.exit(0);
}
if (hits.length) {
  console.error(`Mock code found in production build:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("check-no-mock-bundle: ok");
