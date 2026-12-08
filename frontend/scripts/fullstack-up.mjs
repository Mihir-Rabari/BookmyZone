// Starts the real backend stack for the Playwright `fullstack` project and stays alive until SIGTERM/SIGINT.
//
//   1. copies the sibling ../backend (or $BMZ_BACKEND_DIR) (no node_modules, no dist) to $FULLSTACK_DIR/backend. The original tree is
//      never written to; node_modules is symlinked read-only use and the copy is compiled with `nest build`
//   2. runs the copy's scripts/with-services.mjs (embedded PostgreSQL + Redis in temp dirs) around
//      fullstack-inner.mjs, which migrates, seeds, boots the API, builds and serves the frontend
//   3. SIGTERM is forwarded to that process group so with-services removes its data directories
//
// Output: $FULLSTACK_DIR/env.json (ids, credentials, urls, backend git state) once everything answers.
// Not part of the product: never run it against anything but a throwaway copy.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontendDir = resolve(here, "..");
const backendSrc = resolve(process.env.BMZ_BACKEND_DIR ?? join(frontendDir, "..", "backend"));
const workDir = resolve(process.env.FULLSTACK_DIR ?? join(tmpdir(), "bmz-fullstack"));
const copy = join(workDir, "backend");
// pg_dump and friends are only needed by backend backup tests; embedded PostgreSQL serves the run itself.
const pgBin = process.env.PG_BIN_DIR ?? (existsSync("/projects/sandbox/.bmz-tools/pg17bin") ? "/projects/sandbox/.bmz-tools/pg17bin" : "");

if (!existsSync(join(backendSrc, "package.json"))) throw new Error(`backend not found at ${backendSrc}`);
if (!existsSync(join(backendSrc, "node_modules"))) throw new Error(`run \`npm ci\` in ${backendSrc} first`);
// workDir is deleted below: refuse anything that is not clearly a throwaway fullstack directory, or that contains a source tree.
const contains = (outer, inner) => inner === outer || inner.startsWith(outer + "/");
if (!/fullstack/i.test(workDir) || contains(workDir, backendSrc) || contains(workDir, frontendDir)) {
  throw new Error(`refusing to delete FULLSTACK_DIR=${workDir}: its path must contain "fullstack" and must not contain the backend or frontend`);
}
rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });

const skip = new Set(["node_modules", "dist", "reports", "test", ".git"]);
cpSync(backendSrc, copy, { recursive: true, filter: (src) => !skip.has(src.slice(backendSrc.length + 1).split("/")[0]) });
symlinkSync(join(backendSrc, "node_modules"), join(copy, "node_modules"), "dir");
const git = (...a) => spawnSync("git", ["-C", backendSrc, ...a], { encoding: "utf8" }).stdout?.trim() ?? "";
// Only the backend tree counts as "dirty" for the evidence; frontend changes (screenshots of this very run) are not backend state.
writeFileSync(join(workDir, "backend-state.json"), JSON.stringify({ dir: backendSrc, head: git("rev-parse", "HEAD"), dirty: git("status", "--short", "--", ".").split("\n").filter(Boolean) }, null, 2));

console.log("[fullstack-up] compiling backend copy");
const build = spawnSync(join(copy, "node_modules/.bin/nest"), ["build"], { cwd: copy, stdio: "inherit" });
if (build.status !== 0) throw new Error("backend build failed");

const child = spawn(process.execPath, [join(copy, "scripts/with-services.mjs"), process.execPath, join(here, "fullstack-inner.mjs")], {
  cwd: copy,
  stdio: "inherit",
  detached: true,
  env: {
    ...process.env,
    FULLSTACK_DIR: workDir,
    FRONTEND_DIR: frontendDir,
    ...(pgBin ? { PG_BIN_DIR: pgBin } : {}),
    PATH: `${join(copy, "node_modules/.bin")}:${process.env.PATH}`,
  },
});
let stopping = false;
const stop = (sig) => {
  if (stopping) return;
  stopping = true;
  try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
  setTimeout(() => process.exit(0), 20_000).unref();
  void sig;
};
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
child.on("exit", (code) => process.exit(stopping ? 0 : (code ?? 1)));
