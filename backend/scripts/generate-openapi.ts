import 'reflect-metadata';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/validation';
import { buildOpenApiDocument } from '../src/contracts/openapi';

const OUT = resolve(__dirname, '../../contracts/openapi.json');
/** Checked-in copy consumed by the frontend; it must stay byte-identical to the canonical contract. */
const FRONTEND_COPY = resolve(__dirname, '../../frontend/contracts/openapi.json');

/** Stable key order so regenerated output only changes when the contract changes. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sortKeys(v)]));
  }
  return value;
}

async function main(): Promise<void> {
  // The document is derived from decorators only; no database or Redis connection is opened.
  const config = loadConfig({
    NODE_ENV: 'test', APP_ORIGIN: 'http://localhost:3000', API_BASE_URL: 'http://localhost:3001', BETTER_AUTH_URL: 'http://localhost:3001',
    BETTER_AUTH_SECRET: 'openapi-generation-only-secret-0000000000', DATABASE_URL: 'postgres://invalid:invalid@127.0.0.1:1/none', LOG_LEVEL: 'silent',
  } as NodeJS.ProcessEnv);
  const app = await createApp(config, { logger: false });
  const doc = sortKeys(buildOpenApiDocument(app));
  await app.close();
  const text = JSON.stringify(doc, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
    if (current !== text) {
      console.error('contracts/openapi.json is out of date. Run: npm run openapi:generate');
      process.exit(1);
    }
    const copy = existsSync(FRONTEND_COPY) ? readFileSync(FRONTEND_COPY, 'utf8') : '';
    if (copy !== text) {
      console.error('frontend/contracts/openapi.json differs from contracts/openapi.json. Run: npm run openapi:generate');
      process.exit(1);
    }
    console.log('contracts/openapi.json and frontend/contracts/openapi.json are up to date');
    return;
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, text);
  mkdirSync(dirname(FRONTEND_COPY), { recursive: true });
  writeFileSync(FRONTEND_COPY, text);
  console.log(`wrote ${OUT} and ${FRONTEND_COPY}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
