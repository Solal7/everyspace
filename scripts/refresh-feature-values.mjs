// Rebuilds core/data/feature-values-la.js when Inside Airbnb publishes a newer Los Angeles snapshot.
//
//   node scripts/refresh-feature-values.mjs                     look for a newer snapshot, rebuild if there is one
//   SNAPSHOT_DATE=2026-12-10 node scripts/refresh-feature-values.mjs      use that snapshot instead of looking
//   node scripts/refresh-feature-values.mjs --file listings.csv.gz --snapshot 2026-12-10   use a file already on disk
//   ... --summary-file out.md    also write the before/after summary there (the scheduled job uses it as the pull request text)
//   ... --force                  rebuild even when the snapshot is not newer (after a change of method)
//
// It never writes a table a person should look at first. It stops with a non-zero exit, leaving the table as it was, when:
//   - fewer than 20,000 listings are usable (the file is probably broken or its columns changed),
//   - any figure that was clear moved by more than 10 percentage points, or lost its figure altogether,
//   - the placebo noise of any band with figures is above 10 points (the comparison has stopped being trustworthy), or
//   - the unit tests of the table fail on the new table.
// "No newer snapshot" is a normal outcome and exits 0. The source publishes about four times a year (docs/feature-values.md).
// Only derived figures are kept; the downloaded listings stay in a temporary folder that is removed afterwards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tableFromGz, renderTableFile, TABLE_PATH } from './build-feature-values.mjs';

export const INDEX_URL = 'https://insideairbnb.com/get-the-data/';
export const dataUrl = (date) => `https://data.insideairbnb.com/united-states/ca/los-angeles/${date}/data/listings.csv.gz`;
export const MIN_LISTINGS = 20000;
export const MAX_MOVE = 0.10; // of a share: 10 percentage points
export const MAX_NOISE = 0.10; // log points
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TESTS = ['core/tests/airbnb-amenities.test.mjs', 'core/tests/value-cards.test.mjs'];

const realDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/**
 * The newest Los Angeles snapshot date named on Inside Airbnb's "Get the data" page, or null. Pure.
 * Only links to the detailed listings file count, and only real calendar dates.
 * @param {string} html
 */
export function findLatestSnapshot(html) {
  const dates = [...String(html ?? '').matchAll(/\/united-states\/ca\/los-angeles\/(\d{4}-\d{2}-\d{2})\/data\/listings\.csv\.gz/g)].map((m) => m[1]).filter(realDate);
  return dates.length ? dates.sort().at(-1) : null;
}

const cells = (table) => {
  const out = new Map();
  for (const [kind, K] of Object.entries(table?.kinds ?? {})) for (const [band, B] of Object.entries(K.bands ?? {})) for (const [key, F] of Object.entries(B.features ?? {})) out.set(`${kind}|${band}|${key}`, F);
  return out;
};
const pc = (x) => `${(x * 100).toFixed(1)}%`;
const name = (table, id) => { const [kind, band, key] = id.split('|'); return `${table.labels?.[key] ?? key}, ${kind === 'house' ? 'houses' : 'units'}, ${table.bands?.find((b) => b.key === band)?.label ?? band}`; };

/**
 * Reasons a new table must not replace the old one without a person looking. Empty means it may. Pure.
 * @param {any} prev the table in the repository @param {any} next the table just built
 * @returns {string[]}
 */
export function checkTable(prev, next) {
  const problems = [];
  if (!(next?.listingsUsed >= MIN_LISTINGS)) problems.push(`only ${next?.listingsUsed ?? 0} usable listings (at least ${MIN_LISTINGS.toLocaleString('en-US')} expected): the file may be broken or its columns may have changed`);
  for (const [kind, K] of Object.entries(next?.kinds ?? {})) for (const [band, B] of Object.entries(K.bands ?? {})) {
    if (Object.keys(B.features ?? {}).length && !(B.noise <= MAX_NOISE)) problems.push(`placebo noise for ${kind} ${band} is ${B.noise} log points (limit ${MAX_NOISE}): the comparison is no longer trustworthy there`);
  }
  const was = cells(prev), now = cells(next);
  for (const [id, F] of was) {
    if (!F.clear) continue;
    const G = now.get(id);
    if (!G) { problems.push(`${name(prev, id)} was clear at ${pc(F.share.estimate)} and now has no figure`); continue; }
    if (Math.abs(G.share.estimate - F.share.estimate) > MAX_MOVE) problems.push(`${name(prev, id)} moved from ${pc(F.share.estimate)} to ${pc(G.share.estimate)}, more than ${MAX_MOVE * 100} points`);
  }
  return problems;
}

/**
 * A before/after list of every figure that is clear in either table, as Markdown. Pure.
 * @param {any} prev @param {any} next @param {string[]} [problems]
 */
export function summarize(prev, next, problems = []) {
  const was = cells(prev), now = cells(next);
  const ids = [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id)?.clear || now.get(id)?.clear).sort();
  const show = (F) => (F ? `${pc(F.share.estimate)} (${pc(F.share.low)} to ${pc(F.share.high)})${F.clear ? '' : ', not clear'}` : 'no figure');
  const lines = [
    `Comparable-listing figures rebuilt from the Inside Airbnb Los Angeles snapshot of ${next.snapshot} (was ${prev?.snapshot ?? 'none'}).`,
    '',
    `Listings used: ${next.listingsUsed?.toLocaleString('en-US')} (was ${prev?.listingsUsed?.toLocaleString('en-US') ?? 'n/a'}).`,
    '',
    '| Amenity, kind, size | Before | After |', '|---|---|---|',
    ...ids.map((id) => `| ${name(next.labels ? next : prev, id)} | ${show(was.get(id))} | ${show(now.get(id))} |`),
    '',
    'Each figure is how much more listings with the amenity ask a night than matching ones without it, with a range widened for what the comparison cannot see. Method and limits: docs/feature-values.md.',
  ];
  if (problems.length) lines.push('', '**Not applied. A person must look first:**', ...problems.map((p) => `- ${p}`));
  return lines.join('\n');
}

async function readCurrent() {
  try { return (await import(`${pathToFileURL(TABLE_PATH).href}?t=${Date.now()}`)).FEATURE_VALUES_LA; } catch { return null; }
}

/** @param {string[]} argv */
function options(argv) {
  const o = { file: null, snapshot: process.env.SNAPSHOT_DATE?.trim() || null, summaryFile: null, force: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file') o.file = argv[++i];
    else if (argv[i] === '--snapshot') o.snapshot = argv[++i];
    else if (argv[i] === '--summary-file') o.summaryFile = argv[++i];
    else if (argv[i] === '--force') o.force = true;
    else throw new Error(`unknown option ${argv[i]}`);
  }
  return o;
}

async function main() {
  const o = options(process.argv.slice(2));
  const say = (text) => { console.log(text); if (o.summaryFile) fs.writeFileSync(o.summaryFile, `${text}\n`); };
  const prev = await readCurrent();
  let snapshot = o.snapshot;
  if (!snapshot) {
    const res = await fetch(INDEX_URL, { headers: { 'user-agent': 'feature-values-refresh' } });
    if (!res.ok) throw new Error(`could not read ${INDEX_URL} (HTTP ${res.status})`);
    snapshot = findLatestSnapshot(await res.text());
    if (!snapshot) throw new Error('no Los Angeles snapshot was found on the page: its layout may have changed');
  }
  if (!realDate(snapshot)) throw new Error(`"${snapshot}" is not a date like 2026-12-10`);
  if (!o.force && prev?.snapshot && snapshot <= prev.snapshot) { say(`No newer snapshot: the newest is ${snapshot} and the table is from ${prev.snapshot}.`); return 0; }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-values-'));
  const before = fs.existsSync(TABLE_PATH) ? fs.readFileSync(TABLE_PATH, 'utf8') : null;
  try {
    let file = o.file;
    if (!file) {
      file = path.join(tmp, 'listings.csv.gz');
      const res = await fetch(dataUrl(snapshot));
      if (!res.ok) throw new Error(`could not download the ${snapshot} listings (HTTP ${res.status})`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
    const next = tableFromGz(file, snapshot);
    const problems = checkTable(prev, next);
    if (problems.length) { say(summarize(prev, next, problems)); return 1; }
    fs.writeFileSync(TABLE_PATH, renderTableFile(next));
    const t = spawnSync(process.execPath, ['--test', ...TESTS], { cwd: ROOT, encoding: 'utf8' });
    if (t.status !== 0) {
      if (before != null) fs.writeFileSync(TABLE_PATH, before); // leave the table as it was
      say(summarize(prev, next, ['the table\'s unit tests fail on the new table']));
      console.error(t.stdout.split('\n').filter((l) => /^not ok|error:/.test(l.trim())).slice(0, 20).join('\n'));
      return 1;
    }
    say(summarize(prev, next));
    return 0;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (e) => { console.error(`refresh failed: ${e.message}`); process.exit(1); });
}
