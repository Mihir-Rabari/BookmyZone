// Fails when mock adapter code is present in a production build (run after `npm run build`).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const NEEDLES = ["demo-password", "__bmzMock", "admin@bookmyzone.test", "membership-eval"];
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
for (const d of [".next/static", ".next/server"]) walk(d);
if (hits.length) {
  console.error(`Mock code found in production build:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("check-no-mock-bundle: ok");
