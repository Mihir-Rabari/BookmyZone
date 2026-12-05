// Structural lint for the repository's CI workflow and compose files (no network, no container runtime needed).
// Parses with js-yaml and checks the things that break silently: job/step shape, action pinning format,
// `npm run <script>` names that do not exist, files referenced by build contexts, and duplicate keys.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as yaml from 'js-yaml';

const root = resolve(import.meta.dirname, '../..');
const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8'));

export function lintWorkflow(text) {
  const errors = [];
  let doc;
  try { doc = yaml.load(text); } catch (e) { return [`yaml parse error: ${e.message}`]; }
  if (!doc || typeof doc !== 'object') return ['workflow is not a mapping'];
  if (typeof doc.name !== 'string') errors.push('missing top-level name');
  if (!doc.on) errors.push('missing trigger (on)');
  const jobs = doc.jobs ?? {};
  if (Object.keys(jobs).length === 0) errors.push('no jobs');
  for (const [id, job] of Object.entries(jobs)) {
    if (!job['runs-on']) errors.push(`job ${id}: missing runs-on`);
    if (!Array.isArray(job.steps) || job.steps.length === 0) errors.push(`job ${id}: no steps`);
    for (const need of [job.needs ?? []].flat()) if (!jobs[need]) errors.push(`job ${id}: needs unknown job ${need}`);
    (job.steps ?? []).forEach((s, i) => {
      const where = `job ${id} step ${i + 1}`;
      if (!s.uses && !s.run) errors.push(`${where}: needs uses or run`);
      if (s.uses && s.run) errors.push(`${where}: has both uses and run`);
      if (s.uses && !/^[\w.-]+\/[\w./-]+@[\w.-]+$/.test(s.uses)) errors.push(`${where}: action ${s.uses} is not owner/repo@ref`);
      for (const m of String(s.run ?? '').matchAll(/npm run ([\w:-]+)/g)) if (!(m[1] in pkg.scripts)) errors.push(`${where}: npm script "${m[1]}" does not exist`);
    });
  }
  return errors;
}

export function lintCompose(text, file) {
  const errors = [];
  let doc;
  try { doc = yaml.load(text); } catch (e) { return [`yaml parse error: ${e.message}`]; }
  const services = doc?.services ?? {};
  if (Object.keys(services).length === 0) errors.push('no services');
  for (const [name, s] of Object.entries(services)) {
    if (!s.image && !s.build) errors.push(`service ${name}: needs image or build`);
    const ctx = typeof s.build === 'string' ? s.build : s.build?.context;
    if (ctx && !existsSync(resolve(dirname(file), ctx))) errors.push(`service ${name}: build context ${ctx} not found`);
    const df = s.build?.dockerfile;
    if (df && ctx && !existsSync(resolve(dirname(file), ctx, df))) errors.push(`service ${name}: dockerfile ${df} not found`);
    for (const dep of Object.keys(s.depends_on ?? {})) if (!services[dep]) errors.push(`service ${name}: depends_on unknown service ${dep}`);
  }
  return errors;
}

export function lintDockerfile(text) {
  const errors = [];
  const lines = text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (!/^FROM /i.test(lines[0] ?? '')) errors.push('first instruction must be FROM');
  if (!lines.some((l) => /^USER\s+(?!root)/i.test(l))) errors.push('runtime stage must switch to a non-root USER');
  if (!lines.some((l) => /^(CMD|ENTRYPOINT)\s/i.test(l))) errors.push('missing CMD/ENTRYPOINT');
  for (const l of lines) {
    const m = /^COPY\s+(?:--\S+\s+)*(\S+)\s+\S+$/i.exec(l);
    if (m && !m[1].startsWith('/') && !/--from=/i.test(l) && !m[1].includes('*') && !existsSync(resolve(root, m[1].replace(/\/$/, '')))) errors.push(`COPY source not found in build context: ${m[1]}`);
  }
  return errors;
}

const targets = [
  ['.github/workflows/ci.yml', lintWorkflow],
  ['docker-compose.dev.yml', (t, f) => lintCompose(t, f)],
  ['backend/Dockerfile', lintDockerfile],
];
if (process.argv[1] === import.meta.filename) {
  let failed = 0;
  for (const [rel, fn] of targets) {
    const file = resolve(root, rel);
    const errs = fn(readFileSync(file, 'utf8'), file);
    console.log(`${errs.length === 0 ? 'ok  ' : 'FAIL'} ${rel}`);
    for (const e of errs) console.log(`     - ${e}`);
    failed += errs.length;
  }
  process.exit(failed ? 1 : 0);
}
