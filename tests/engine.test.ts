import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vectors from './vectors.json';
import * as engine from '../src/engine';
const monoPath = resolve(__dirname, '../../../packages/spec/vectors/retraction-review-queue.json');
describe('golden cases', () => {
 it.skipIf(!existsSync(monoPath))('matches the factory vectors', () => { expect(JSON.parse(readFileSync(monoPath, 'utf8'))).toEqual(vectors); });
 for (const c of vectors.cases) it(c.name, () => { const fn = engine[c.function as keyof typeof engine] as (...args: unknown[]) => unknown; expect(fn(...c.args)).toEqual(c.expected); });
 it('has at least 20 cases', () => { expect(vectors.cases.length).toBeGreaterThanOrEqual(20); });
 it('rejects a file above the byte limit', () => { expect(() => engine.parseCsv('x'.repeat(engine.MAX_BYTES + 1))).toThrow('20 MB'); });
 it('checks UTF-8 bytes rather than character count', () => { expect(() => engine.parseCsv('é'.repeat(engine.MAX_BYTES / 2 + 1))).toThrow('20 MB'); });
 it('rejects duplicate column names', () => { expect(() => engine.parseCsv('DOI,DOI\n')).toThrow('unique'); });
 it('drops trailing punctuation from a Pandoc key', () => { expect(engine.citationKeys('[see @Lee2020.] [@Kim:2019a:, p. 3] [@a.b-c/d]')).toEqual(['Lee2020', 'Kim:2019a', 'a.b-c/d']); });
 it('preserves manuscript text', () => { const n = { path: 'm.md', doi: '', citekey: '', text: '[@Lee2020, 4]', links: [] }; const before = JSON.stringify(n); engine.buildQueue(engine.parseCsv('DOI,Type,Date\n10.1234/abc,Correction,2026'), { doi: 0, type: 1, date: 2 }, [n]); expect(JSON.stringify(n)).toBe(before); });
});
describe('defensive edge cases', () => {
 it('handles null, undefined, and non-string inputs in parseCsv, defaultMap, reviewId, citationKeys, and localReport', () => {
  expect(() => engine.parseCsv(null as unknown as string)).toThrow('unique nonempty');
  expect(() => engine.parseCsv(undefined as unknown as string)).toThrow('unique nonempty');
  expect(engine.defaultMap(null as unknown as string[])).toEqual({ doi: -1, type: -1, date: -1 });
  expect(engine.defaultMap([null as unknown as string, 'DOI', 'Type', 'Date'])).toEqual({ doi: 1, type: 2, date: 3 });
  expect(engine.reviewId(null as unknown as string, undefined as unknown as string, null as unknown as string, undefined as unknown as string)).toBe('["","","",""]');
  expect(engine.citationKeys(null as unknown as string)).toEqual([]);
  expect(engine.citationKeys(undefined as unknown as string)).toEqual([]);
  expect(JSON.parse(engine.localReport(null as unknown as engine.Queue, null as unknown as string, undefined as unknown as string, null as unknown as string))).toEqual({ created: '', source: '', fileDate: '', matchedRows: 0, warnings: [], items: [] });
 });
 it('strips UTF-8 BOM and handles CRLF and standalone CR in citationKeys and parseCsv', () => {
  const bomFrontmatter = '\uFEFF---\r\ntitle: "[@IgnoredKey]"\r\n---\r\nBody cites [@RealKey2026].\r';
  expect(engine.citationKeys(bomFrontmatter)).toEqual(['RealKey2026']);
  const crFrontmatter = '\uFEFF---\rtitle: "[@IgnoredCR]"\r---\rBody [@KeepCR].';
  expect(engine.citationKeys(crFrontmatter)).toEqual(['KeepCR']);
  const csv = engine.parseCsv('\uFEFFDOI,Type,Date\r\n10.1234/a,"Line1\rLine2",2026-01-01\r10.1234/b,Retraction,2026-02-02');
  expect(csv.headers).toEqual(['DOI', 'Type', 'Date']);
  expect(csv.rows).toHaveLength(2);
  expect(csv.rows[0]?.line).toBe(2);
  expect(csv.rows[1]?.line).toBe(4);
 });
 it('guards buildQueue against null csv, NaN map indices, malformed notes, and null checked map', () => {
  const csv = engine.parseCsv('DOI,Type,Date\n10.1234/abc,Retraction,2026-01-01');
  expect(engine.buildQueue(null as unknown as engine.Csv, { doi: 0, type: 1, date: 2 }, []).warnings).toEqual(['Map the DOI, notice type, and date columns.']);
  expect(engine.buildQueue(csv, { doi: Number.NaN, type: 1, date: 2 }, []).warnings).toEqual(['Map the DOI, notice type, and date columns.']);
  expect(engine.buildQueue(csv, null as unknown as engine.ColumnMap, []).warnings).toEqual(['Map the DOI, notice type, and date columns.']);
  const badNotes = [null as unknown as engine.Note, { path: 'ref.md', doi: '10.1234/abc', citekey: 'Key1', text: null as unknown as string, links: null as unknown as string[] }];
  const q = engine.buildQueue(csv, { doi: 0, type: 1, date: 2 }, badNotes, null as unknown as Record<string, boolean>);
  expect(q.matchedRows).toBe(1);
  expect(q.items).toHaveLength(1);
  expect(q.items[0]?.checked).toBe(false);
 });
});
