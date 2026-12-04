export const MAX_BYTES = 20 * 1024 * 1024;
export interface ColumnMap { doi: number; type: number; date: number }
export interface CsvRow { cells: string[]; line: number; warning: string }
export interface Csv { headers: string[]; rows: CsvRow[] }
export interface Note { path: string; doi: unknown; citekey: unknown; text: string; links: string[] }
export interface ReviewItem { id: string; path: string; reference: string; doi: string; type: string; date: string; row: string[]; line: number; reason: string; checked: boolean }
export interface Queue { items: ReviewItem[]; warnings: string[]; matchedRows: number }
export function normalizeDoi(value: unknown): string {
 if (typeof value !== 'string') return '';
 const doi = value.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();
 return /^10\.\d{4,9}\/[^\s]+$/.test(doi) ? doi : '';
}
/** Parse comma-separated text. Retain quoted commas, newlines, and escaped quotes. */
export function parseCsv(input: string): Csv {
 const raw = typeof input === 'string' ? input : '';
 if (new TextEncoder().encode(raw).length > MAX_BYTES) throw new Error('CSV exceeds the 20 MB limit.');
 const text = raw.replace(/^\uFEFF/, '');
 const records: CsvRow[] = []; let cells: string[] = []; let cell = ''; let quoted = false; let closed = false; let warning = ''; let line = 1; let start = 1;
 const finishCell = () => { cells.push(cell); cell = ''; closed = false; };
 const finishRow = () => { finishCell(); if (cells.some(x => x !== '') || warning) records.push({ cells, line: start, warning }); cells = []; warning = ''; start = line + 1; };
 for (let i = 0; i < text.length; i++) {
  const ch = text[i]!;
  if (quoted) {
   if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; closed = true; } }
   else { cell += ch; if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++; }
  } else if (ch === ',') finishCell();
  else if (ch === '\n' || ch === '\r') { finishRow(); if (ch === '\r' && text[i + 1] === '\n') i++; line++; }
  else if (ch === '"' && cell === '' && !closed) quoted = true;
  else { if (closed || ch === '"') warning = 'Invalid quote placement'; cell += ch; }
 }
 if (quoted) warning = 'Unclosed quoted field';
 if (cell || cells.length || warning) finishRow();
 const header = records.shift(); const headers = header?.cells ?? [];
 if (header?.warning) throw new Error('Invalid CSV header.');
 if (headers.length === 0 || new Set(headers).size !== headers.length || headers.some(h => !h.trim())) throw new Error('CSV needs unique nonempty column names.');
 return { headers, rows: records.map(r => ({ ...r, warning: r.warning || (r.cells.length !== headers.length ? 'Column count differs from header' : '') })) };
}
export function defaultMap(headers: string[]): ColumnMap {
 const list = Array.isArray(headers) ? headers : [];
 const find = (names: string[]) => list.findIndex(h => typeof h === 'string' && names.includes(h.trim().toLowerCase()));
 const orig = find(['originalpaperdoi']);
 return { doi: orig >= 0 ? orig : find(['doi']), type: find(['noticetype', 'notice type', 'type', 'retractionnature']), date: find(['noticedate', 'notice date', 'date', 'retractiondate']) };
}
export function reviewId(path: string, doi: string, type: string, date: string): string {
 const p = typeof path === 'string' ? path : '';
 const d = typeof doi === 'string' ? doi : '';
 const t = typeof type === 'string' ? type.trim() : '';
 const dt = typeof date === 'string' ? date.trim() : '';
 return JSON.stringify([p, d, t, dt]);
}
/** Only bracketed simple Pandoc keys. Punctuation is internal only. Leave source text unchanged. */
export function citationKeys(text: string): string[] {
 if (typeof text !== 'string' || !text) return [];
 const body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '').replace(/`[^`\n]*`/g, '');
 const keys = new Set<string>();
 for (const bracket of body.matchAll(/\[([^\]\n]+)\]/g)) for (const m of bracket[1]!.matchAll(/(?:^|[\s;])-?@([A-Za-z0-9_](?:[A-Za-z0-9_]|[:./-](?=[A-Za-z0-9_]))*)/g)) keys.add(m[1]!);
 return [...keys];
}
export function buildQueue(csv: Csv, map: ColumnMap, notes: Note[], checked: Record<string, boolean> = {}): Queue {
 const items: ReviewItem[] = []; const warnings: string[] = []; let matchedRows = 0;
 const headers = csv && Array.isArray(csv.headers) ? csv.headers : [];
 const rows = csv && Array.isArray(csv.rows) ? csv.rows : [];
 const safeNotes = Array.isArray(notes) ? notes.filter((n): n is Note => Boolean(n && typeof n === 'object' && typeof n.path === 'string')) : [];
 const checkedMap = checked && typeof checked === 'object' ? checked : {};
 if (!map || typeof map !== 'object' || ![map.doi, map.type, map.date].every(i => Number.isInteger(i) && i >= 0 && i < headers.length)) return { items, warnings: ['Map the DOI, notice type, and date columns.'], matchedRows };
 const keyOwners = new Map<string, Note[]>();
 for (const n of safeNotes) if (typeof n.citekey === 'string' && n.citekey.trim()) { const k = n.citekey.trim(); const owners = keyOwners.get(k); if (owners) owners.push(n); else keyOwners.set(k, [n]); }
 const citations = new Map(safeNotes.map(n => [n.path, citationKeys(n.text)]));
 // Indexes keep matching near linear for large lists and vaults. Items keep the note order.
 const byDoi = new Map<string, number[]>(); const linkers = new Map<string, number[]>(); const citers = new Map<string, number[]>();
 const add = <T>(m: Map<string, T[]>, k: string, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
 safeNotes.forEach((n, i) => {
  const d = normalizeDoi(n.doi); if (d) add(byDoi, d, i);
  const links = Array.isArray(n.links) ? n.links : [];
  for (const l of new Set(links)) if (typeof l === 'string') add(linkers, l, i);
  for (const k of citations.get(n.path) ?? []) add(citers, k, i);
 });
 for (const row of rows) {
  if (!row || !Array.isArray(row.cells)) continue;
  const doi = normalizeDoi(row.cells[map.doi]);
  if (row.warning || !doi) { warnings.push(`Row ${row.line}: ${row.warning || 'DOI is unavailable or invalid'}.`); continue; }
  const refs = byDoi.get(doi) ?? [];
  if (refs.length) matchedRows++;
  for (const r of refs) {
   const ref = safeNotes[r]!;
   const key = typeof ref.citekey === 'string' ? ref.citekey.trim() : '';
   const ambiguous = key !== '' && (keyOwners.get(key)?.length ?? 0) > 1;
   if (ambiguous) warnings.push(`Row ${row.line}: citekey ${key} has several reference notes; citation matches are excluded.`);
   const candidates = new Set([r, ...(linkers.get(ref.path) ?? []), ...(key && !ambiguous ? citers.get(key) ?? [] : [])]);
   for (const note of [...candidates].sort((a, b) => a - b).map(i => safeNotes[i]!)) {
    const noteLinks = Array.isArray(note.links) ? note.links : [];
    const reason = note.path === ref.path ? 'Reference DOI' : noteLinks.includes(ref.path) ? 'Native link' : key && !ambiguous && citations.get(note.path)?.includes(key) ? `Pandoc @${key}` : '';
    if (!reason) continue;
    const rawType = row.cells[map.type]; const rawDate = row.cells[map.date];
    const type = typeof rawType === 'string' ? rawType.trim() : ''; const date = typeof rawDate === 'string' ? rawDate.trim() : '';
    const id = reviewId(note.path, doi, type, date);
    items.push({ id, path: note.path, reference: ref.path, doi, type, date, row: [...row.cells], line: row.line, reason, checked: checkedMap[id] === true });
   }
  }
 }
 return { items, warnings: [...new Set(warnings)], matchedRows };
}
export function localReport(queue: Queue, source: string, fileDate: string, now: string): string {
 const safeQueue = queue && typeof queue === 'object' ? queue : { items: [], warnings: [], matchedRows: 0 };
 return JSON.stringify({ created: typeof now === 'string' ? now : '', source: typeof source === 'string' ? source : '', fileDate: typeof fileDate === 'string' ? fileDate : '', matchedRows: Number.isFinite(safeQueue.matchedRows) ? safeQueue.matchedRows : 0, warnings: Array.isArray(safeQueue.warnings) ? safeQueue.warnings : [], items: Array.isArray(safeQueue.items) ? safeQueue.items : [] }, null, 2) + '\n';
}
