// Measures how well the photo reader (platform/supabase/functions/photo-tag) labels real photos, so a change to its instructions
// can be judged by numbers instead of by feel. It sends the function's own request (same instructions, same model, same reading
// of the answer) straight to the Claude API from this machine and compares each answer with what a person said the photo shows.
//
//   ANTHROPIC_API_KEY=... node scripts/eval-photo-reader.mjs --photos <folder> --truth <truth.csv> --out run1.json --yes
//
//   truth.csv   one row per photo, written by a person BEFORE looking at any answer:
//                 file,label,features,issues
//                 pool-1.jpg,pool,private_pool|hot_tub,
//                 den.jpg,living_room,fireplace,dark
//               label is one of the reader's labels; features and issues are separated by | and may be empty.
//   --set tune|test|all   which half to run (default all). Photos are split in two by their file name, always the same way.
//                         Change the instructions looking only at "tune" mistakes; a change counts only if "test" gets better too.
//   --compare prev.json   print this run next to an earlier one
//   --limit N             at most N photos        --model <id>   another model than the function's default
//   --yes                 required to spend money: without it the script prints the estimated cost and stops
//
// It needs Node 22.18 or newer (it imports the function's TypeScript file directly). On a Mac each photo is shrunk with `sips` to
// 1,024 px JPEG, as the page does; elsewhere give it JPEG, PNG or WebP files that are already small. Photos and answers stay on
// this machine; only the run's numbers are written to --out. Never commit photos, truth files with file names, or the key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Anthropic's list price for Claude Haiku 5.5, dollars per million tokens, as of 2026-11-03 (prompts up to 100K tokens). */
export const PRICE = { input: 0.10, output: 0.50 };
export const SURE = 0.6; // the page treats a guess at or above this as settled
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

/** @param {string} text truth.csv @param {{labels: readonly string[], features: readonly string[], issues: readonly string[]}} lists */
export function parseTruth(text, lists) {
  const rows = [], problems = [];
  const lines = String(text).replace(/\r/g, '').split('\n').filter((l) => l.trim());
  const head = (lines.shift() ?? '').toLowerCase().split(',').map((x) => x.trim());
  if (head.join(',') !== 'file,label,features,issues') return { rows, problems: ['the first line must be: file,label,features,issues'] };
  const list = (v, allowed, what, file) => String(v ?? '').split('|').map((x) => x.trim()).filter(Boolean).filter((x) => { if (allowed.includes(x)) return true; problems.push(`${file}: "${x}" is not a known ${what}`); return false; });
  const seen = new Set();
  for (const line of lines) {
    const [file, label, features, issues, ...rest] = line.split(',').map((x) => x.trim());
    if (!file || rest.length) { problems.push(`could not read the row: ${line}`); continue; }
    if (seen.has(file)) { problems.push(`${file}: listed twice`); continue; }
    if (!lists.labels.includes(label)) { problems.push(`${file}: "${label}" is not a known label`); continue; }
    seen.add(file);
    rows.push({ file, label, features: list(features, lists.features, 'feature', file), issues: list(issues, lists.issues, 'issue', file) });
  }
  return { rows, problems };
}

/** Which half a photo belongs to: decided by its file name alone, so it never changes between runs. @param {string} file */
export const setOf = (file) => (parseInt(createHash('sha256').update(file).digest('hex').slice(0, 8), 16) % 2 === 0 ? 'tune' : 'test');

/**
 * The scores of one run. Pure.
 * @param {Array<{file: string, label: string, features: string[], issues: string[]}>} truth
 * @param {Map<string, {label: string, confidence: number, features: string[], issues: string[]}>} answers by file
 */
export function score(truth, answers) {
  const rows = truth.filter((t) => answers.has(t.file));
  const byLabel = {}, confusions = {}, mistakes = [];
  let right = 0, sure = 0, sureRight = 0, sureWrong = 0;
  for (const t of rows) {
    const a = answers.get(t.file), ok = a.label === t.label, isSure = a.confidence >= SURE;
    const L = (byLabel[t.label] ??= { photos: 0, right: 0 }); L.photos++; if (ok) { L.right++; right++; }
    if (isSure) { sure++; if (ok) sureRight++; else sureWrong++; }
    if (!ok) { confusions[`${t.label} -> ${a.label}`] = (confusions[`${t.label} -> ${a.label}`] ?? 0) + 1; mistakes.push({ file: t.file, truth: t.label, answer: a.label, confidence: a.confidence }); }
  }
  const lists = (key) => {
    const out = {};
    for (const t of rows) {
      const got = new Set(answers.get(t.file)[key]), want = new Set(t[key]);
      for (const id of new Set([...got, ...want])) { const c = (out[id] ??= { said: 0, there: 0, both: 0 }); if (got.has(id)) c.said++; if (want.has(id)) c.there++; if (got.has(id) && want.has(id)) c.both++; }
    }
    return out;
  };
  return { photos: rows.length, right, accuracy: rows.length ? right / rows.length : null, sure, sureRight, sureWrong, byLabel,
    confusions: Object.entries(confusions).sort((a, b) => b[1] - a[1]), mistakes, features: lists('features'), issues: lists('issues') };
}

/** A plain-text report of a scored run. @param {ReturnType<typeof score>} s @param {{input_tokens: number, output_tokens: number}} usage */
export function report(s, usage, title = 'Run') {
  const cost = (usage.input_tokens * PRICE.input + usage.output_tokens * PRICE.output) / 1e6;
  const out = [`${title}: ${s.photos} photos`,
    `  What it shows: ${s.right} of ${s.photos} right (${pct(s.right, s.photos)})`,
    `  Sure of itself (confidence ${SURE} or more) on ${s.sure}: ${s.sureRight} right, ${s.sureWrong} wrong. A sure wrong answer is the costly kind: the page takes it as settled.`,
    '  By label: ' + Object.entries(s.byLabel).sort().map(([k, v]) => `${k} ${v.right}/${v.photos}`).join(', ')];
  if (s.confusions.length) out.push('  Mixed up (what it is -> what it said): ' + s.confusions.map(([k, n]) => `${k} x${n}`).join(', '));
  for (const [name, table] of [['Amenities', s.features], ['Problems', s.issues]]) {
    const rows = Object.entries(table).sort();
    if (rows.length) out.push(`  ${name} (said / really there / both): ` + rows.map(([k, v]) => `${k} ${v.said}/${v.there}/${v.both}`).join(', '));
  }
  out.push(`  Tokens: ${usage.input_tokens.toLocaleString('en-US')} in, ${usage.output_tokens.toLocaleString('en-US')} out. Cost at list price: $${cost.toFixed(4)}, $${s.photos ? (cost / s.photos).toFixed(5) : 'n/a'} a photo.`);
  return out.join('\n');
}

const MEDIA = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
/** A photo as the page would send it: on a Mac, shrunk to 1,024 px JPEG with sips; elsewhere the file itself if it is small enough. */
function prepare(file, tmp, maxChars) {
  if (process.platform === 'darwin') {
    const out = path.join(tmp, `${createHash('sha256').update(file).digest('hex').slice(0, 16)}.jpg`);
    const r = spawnSync('sips', ['-Z', '1024', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', file, '--out', out], { encoding: 'utf8' });
    if (r.status === 0 && fs.existsSync(out)) return { media_type: 'image/jpeg', data: fs.readFileSync(out).toString('base64') };
  }
  const media_type = MEDIA[path.extname(file).toLowerCase()];
  if (!media_type) return null;
  const data = fs.readFileSync(file).toString('base64');
  return data.length <= maxChars ? { media_type, data } : null;
}

async function main() {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
  const flag = (name) => process.argv.includes(`--${name}`);
  const P = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'platform', 'supabase', 'functions', '_shared', 'photo-tag.ts')).href);
  const dir = arg('photos'), truthPath = arg('truth'), which = arg('set') ?? 'all', model = arg('model') ?? P.DEFAULT_MODEL;
  if (!dir || !truthPath || !['tune', 'test', 'all'].includes(which)) { console.error('usage: node scripts/eval-photo-reader.mjs --photos <folder> --truth <truth.csv> [--set tune|test|all] [--out run.json] [--compare prev.json] [--limit N] [--model id] --yes'); return 2; }
  const { rows: all, problems } = parseTruth(fs.readFileSync(truthPath, 'utf8'), { labels: P.PHOTO_LABEL_IDS, features: P.PHOTO_FEATURE_IDS, issues: P.PHOTO_ISSUE_IDS });
  if (problems.length) { console.error(`The truth file has problems:\n- ${problems.join('\n- ')}`); return 2; }
  let truth = all.filter((t) => which === 'all' || setOf(t.file) === which);
  const limit = Number(arg('limit')); if (Number.isInteger(limit) && limit > 0) truth = truth.slice(0, limit);
  if (!truth.length) { console.error('No photos to run.'); return 2; }
  const guess = (truth.length * (800 * PRICE.input + 80 * PRICE.output)) / 1e6;
  console.log(`${truth.length} photos (${which}), model ${model}. Rough cost before running: $${guess.toFixed(4)} (from about 800 tokens in and 80 out a photo, as measured on 2026-11-30).`);
  if (!flag('yes')) { console.log('Nothing was sent. Add --yes to run it.'); return 0; }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { console.error('Set ANTHROPIC_API_KEY in this shell first. Nothing was sent.'); return 2; }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-eval-'));
  const answers = new Map(), usage = { input_tokens: 0, output_tokens: 0 }, skipped = [];
  try {
    for (let i = 0; i < truth.length; i += P.MAX_IMAGES) {
      const batch = [];
      for (const [k, t] of truth.slice(i, i + P.MAX_IMAGES).entries()) {
        const file = path.join(dir, t.file);
        const img = fs.existsSync(file) ? prepare(file, tmp, P.MAX_IMAGE_CHARS) : null;
        if (!img) { skipped.push(t.file); continue; }
        batch.push({ id: `p${i + k}`, file: t.file, ...img }); // the file name is never sent
      }
      if (!batch.length) continue;
      const images = batch.map(({ id, media_type, data }) => ({ id, media_type, data }));
      const res = await fetch(P.ANTHROPIC_URL, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': P.ANTHROPIC_VERSION }, body: JSON.stringify(P.buildRequest(images, model)) });
      const body = await res.json().catch(() => null);
      if (!res.ok) { console.error(`The API answered ${res.status}: ${JSON.stringify(body?.error ?? body).slice(0, 300)}`); return 1; }
      const reply = P.parseReply(body, images, model);
      if (!reply) { console.error(`An answer could not be read (stop reason: ${body?.stop_reason}). First 300 characters: ${JSON.stringify(body?.content).slice(0, 300)}`); return 1; }
      usage.input_tokens += reply.usage.input_tokens; usage.output_tokens += reply.usage.output_tokens;
      reply.tags.forEach((tag, k) => answers.set(batch[k].file, tag));
      console.log(`  read ${Math.min(i + P.MAX_IMAGES, truth.length)} of ${truth.length}`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  const s = score(truth, answers);
  console.log(`\n${report(s, usage, `This run (${which})`)}`);
  if (skipped.length) console.log(`  Skipped (missing, wrong type or too large): ${skipped.join(', ')}`);
  if (s.mistakes.length) console.log('  Mistakes:\n' + s.mistakes.map((m) => `    ${m.file}: is ${m.truth}, said ${m.answer} (${m.confidence})`).join('\n'));
  const run = { at: new Date().toISOString(), model, set: which, instructionsDigest: createHash('sha256').update(P.SYSTEM_PROMPT).digest('hex').slice(0, 12), usage, score: { ...s, mistakes: s.mistakes.length } };
  if (arg('out')) { fs.writeFileSync(arg('out'), `${JSON.stringify(run, null, 1)}\n`); console.log(`\nWrote ${arg('out')} (numbers only, no file names).`); }
  if (arg('compare')) {
    const prev = JSON.parse(fs.readFileSync(arg('compare'), 'utf8'));
    console.log(`\nEarlier run (${prev.set}, instructions ${prev.instructionsDigest}, ${prev.at}): ${prev.score.right} of ${prev.score.photos} right, ${prev.score.sureWrong} sure and wrong.`);
    console.log(`This run    (${which}, instructions ${run.instructionsDigest}): ${s.right} of ${s.photos} right, ${s.sureWrong} sure and wrong.`);
    if (prev.set !== which || prev.score.photos !== s.photos) console.log('These two runs are not over the same photos, so the difference means little.');
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => process.exit(c), (e) => { console.error(`failed: ${e.message}`); process.exit(1); });
