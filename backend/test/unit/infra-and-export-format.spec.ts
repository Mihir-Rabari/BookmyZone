import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without type declarations
import { lintCompose, lintDockerfile, lintWorkflow } from '../../scripts/lint-yaml.mjs';
import { safeText, toCsv, toXlsx } from '../../src/modules/reports/export-format';
import { backoffMs } from '../../src/modules/jobs/jobs.service';

const root = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('CI, compose and Dockerfile lint', () => {
  it('the committed files pass', () => {
    expect(lintWorkflow(read('.github/workflows/ci.yml'))).toEqual([]);
    expect(lintCompose(read('docker-compose.dev.yml'), resolve(root, 'docker-compose.dev.yml'))).toEqual([]);
    expect(lintDockerfile(read('backend/Dockerfile'))).toEqual([]);
  });

  it('the lint rejects broken workflows (so a pass means something)', () => {
    expect(lintWorkflow('name: x\non: push\njobs:\n  a:\n    steps:\n      - run: npm run does-not-exist\n')).toEqual(expect.arrayContaining(['job a: missing runs-on', 'job a step 1: npm script "does-not-exist" does not exist']));
    expect(lintWorkflow('name: x\non: push\njobs:\n  a:\n    runs-on: u\n    needs: b\n    steps:\n      - uses: actions/checkout\n')).toEqual(expect.arrayContaining(['job a: needs unknown job b', 'job a step 1: action actions/checkout is not owner/repo@ref']));
    expect(lintWorkflow('name: [unclosed')[0]).toMatch(/parse error/);
    expect(lintCompose('services:\n  a:\n    build: ./nope\n    depends_on: [b]\n', resolve(root, 'x.yml'))).toEqual(expect.arrayContaining(['service a: build context ./nope not found']));
    expect(lintDockerfile('FROM node:22\nCOPY missing.json ./\n')).toEqual(expect.arrayContaining(['runtime stage must switch to a non-root USER', 'missing CMD/ENTRYPOINT', 'COPY source not found in build context: missing.json']));
  });
});

describe('export cells and job backoff', () => {
  it('prefixes cells that a spreadsheet would execute as formulas', () => {
    for (const v of ['=1+1', '+1', '-1', '@x', '\tx', '\rx']) expect(safeText(v).startsWith("'")).toBe(true);
    expect(safeText('Asha')).toBe('Asha');
    expect(safeText('a=b')).toBe('a=b');
  });

  it('writes numbers as numbers, quotes separators and sanitises text in CSV', () => {
    const csv = toCsv(['a', 'b', 'c'], [['=cmd', -5, 'x,"y"'], [null, 12, true]]).toString('utf8');
    expect(csv).toBe('\uFEFFa,b,c\r\n\'=cmd,-5,"x,""y"""\r\n,12,true\r\n');
  });

  it('builds a zip-framed xlsx whose text cells are inline strings and never formulas', () => {
    const x = toXlsx(['n', 'v'], [['=SUM(1)', 5]]);
    expect(x.subarray(0, 4).toString('hex')).toBe('504b0304');
    expect(x.includes(Buffer.from('<f>'))).toBe(false);
    expect(x.includes(Buffer.from('&apos;=SUM(1)'))).toBe(true);
    expect(x.includes(Buffer.from('<c r="B2"><v>5</v></c>'))).toBe(true);
  });

  it('backs off exponentially up to a cap', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([5000, 10000, 20000, 40000]);
    expect(backoffMs(30)).toBe(15 * 60_000);
  });
});
