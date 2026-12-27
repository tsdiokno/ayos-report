#!/usr/bin/env node
/**
 * Weekly agency-contact refresher ("the agent" in `.github/workflows/agency-contacts.yml`).
 *
 * For every registry entry (`data/agency-contacts.json`) that is flagged `needs_check`, whose
 * address bounced (Resend webhook → `dispatch_bounces`), was never checked, or was last checked
 * more than 90 days ago, this script:
 *
 *   1. fetches ONLY the entry's configured `contactPageUrl` (bounded timeout/size, same-host),
 *   2. extracts the page's own e-mail addresses (visible text + `mailto:` hrefs) and drops any
 *      domain without an MX record (DNS-over-HTTPS, keyless),
 *   3. asks the free-tier Gemini API to choose which of those addresses is the official
 *      role-based contact and to quote the sentence where it appears,
 *   4. enforces the hard guardrail (`scripts/lib/agencyContactGuardrail.mjs`): the chosen
 *      address must be one of the page's extracted addresses and the quote must be a substring
 *      of the page's visible text. A failed guardrail changes nothing,
 *   5. on a change, updates the registry, regenerates `lib/reportDispatch/recipients.data.ts`,
 *      pushes a branch and opens a pull request with `gh` — a human taps Merge.
 *
 * A model can only pick among addresses the page itself printed; it can never invent one. A
 * "last checked" timestamp per entry lives in an Actions-cache-backed state file so git diffs
 * appear only when an address actually changes.
 *
 * Usage:
 *   node scripts/refresh-agency-contacts.mjs [--dry-run] [--limit N] [--only <entry-id>]
 *
 * Env: GEMINI_CONTACTS_API_KEY (optional dedicated key) else GEMINI_API_KEY (required to
 *      pick), GEMINI_CONTACTS_MODEL (default below: the text model, never the photo-check
 *      vision model), SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (optional; reads
 *      dispatch_bounces), CONTACTS_STATE_FILE (optional; default a temp file), GH_TOKEN
 *      (for `gh pr create`).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateContactCandidate,
  extractEmailSnippets,
  extractEmailsFromHtml,
  htmlToText,
} from './lib/agencyContactGuardrail.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const registryPath = join(root, 'data', 'agency-contacts.json');
const generatorPath = join(root, 'scripts', 'build-dispatch-recipients.mjs');
const statePath =
  (process.env.CONTACTS_STATE_FILE || '').trim() ||
  join(tmpdir(), 'ayosreport-agency-contacts-state.json');

const RECHECK_AFTER_DAYS = 90;
const BOUNCE_LOOKBACK_DAYS = 90;
const BOUNCE_READ_LIMIT = 200;
const DEFAULT_CANDIDATE_LIMIT = 20;
const FETCH_TIMEOUT_MS = 15_000;
const DOH_TIMEOUT_MS = 10_000;
const GEMINI_TIMEOUT_MS = 30_000;
const PAGE_MAX_CHARS = 400_000;
const SNIPPET_MAX_CHARS = 600;
const DELAY_BETWEEN_CANDIDATES_MS = 1_500;
// Text-only pick-from-page task: default to the text model, never `gemini-3.8-flash` — that
// is the photo-check vision model (`GEMINI_VISION_MODEL`), and a weekly batch job must not
// share its capacity. Override with GEMINI_CONTACTS_MODEL only with another text model.
const GEMINI_DEFAULT_MODEL = 'gemini-4-hydrogen';
// Stop the batch after this many consecutive Gemini failures (upstream 429/5xx, timeout,
// network, key/model misconfiguration): the next candidate would fail the same way, and
// hammering a shared API is how one batch job turns into a model-wide outage.
const GEMINI_MAX_CONSECUTIVE_UNAVAILABLE = 2;
const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const USER_AGENT = 'AyosReport-ContactCheck/1.0 (civic report routing; contact verification)';
const DAY_MS = 24 * 60 * 60 * 1000;

function log(message) {
  console.info(`[agency-contacts] ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs() {
  const argv = process.argv.slice(2);
  const args = { dryRun: false, limit: DEFAULT_CANDIDATE_LIMIT, only: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--limit') {
      const value = Number.parseInt(argv[i + 1] || '', 10);
      if (Number.isFinite(value) && value > 0) {
        args.limit = value;
        i += 1;
      }
    } else if (arg === '--only') {
      args.only = String(argv[i + 1] || '').trim();
      i += 1;
    }
  }
  return args;
}

function loadState() {
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        version: 1,
        checked: parsed.checked && typeof parsed.checked === 'object' ? parsed.checked : {},
      };
    }
  } catch {
    // missing or unreadable state simply means everything is due for a check
  }
  return { version: 1, checked: {} };
}

function saveState(state) {
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    log(`state_write_failed err=${err?.name || 'unknown'}`);
  }
}

function normalizedHost(url) {
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Reads recent bounce recipients from the hosted ledger; absent config is a skip, not an error. */
async function fetchSupabaseBounces() {
  const baseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!baseUrl || !key) {
    return { rows: [], note: 'bounce source skipped: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set' };
  }
  const cutoff = new Date(Date.now() - BOUNCE_LOOKBACK_DAYS * DAY_MS).toISOString();
  try {
    const res = await fetch(
      `${baseUrl}/rest/v1/dispatch_bounces?select=agency_email,created_at&created_at=gte.${encodeURIComponent(
        cutoff
      )}&order=created_at.desc&limit=${BOUNCE_READ_LIMIT}`,
      {
        headers: { apikey: key, authorization: `Bearer ${key}`, accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }
    );
    if (!res.ok) return { rows: [], note: `bounce source unavailable: http_${res.status}` };
    const rows = await res.json();
    if (!Array.isArray(rows)) return { rows: [], note: 'bounce source returned an unexpected shape' };
    return {
      rows: rows.slice(0, BOUNCE_READ_LIMIT),
      note: `bounces read: ${rows.length} (last ${BOUNCE_LOOKBACK_DAYS}d)`,
    };
  } catch (err) {
    return { rows: [], note: `bounce source error: ${err?.name || 'unknown'}` };
  }
}

/** `true` = MX present, `false` = definitively no MX, `null` = resolver could not say. */
async function hasMx(domain, cache) {
  if (cache.has(domain)) return cache.get(domain);
  let result = null;
  try {
    const res = await fetch(`${DOH_ENDPOINT}?name=${encodeURIComponent(domain)}&type=MX`, {
      headers: { accept: 'application/dns-json', 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(DOH_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.Status === 0) result = (data.Answer || []).some((answer) => answer.type === 15);
      else if (data?.Status === 3) result = false; // NXDOMAIN
      else result = null; // SERVFAIL / refused: unknown, never drop a candidate on this
    }
  } catch {
    result = null;
  }
  cache.set(domain, result);
  return result;
}

function selectCandidates(registry, state, bounceEmails, args) {
  const now = Date.now();
  const staleCutoff = now - RECHECK_AFTER_DAYS * DAY_MS;
  const scored = [];
  for (const entry of registry) {
    if (!entry || typeof entry.id !== 'string') continue;
    if (args.only && entry.id !== args.only) continue;
    const reasons = [];
    if (entry.status === 'needs_check') reasons.push('flagged');
    if (bounceEmails.has(String(entry.email || '').trim().toLowerCase())) reasons.push('bounced');
    const checkedMs = state.checked[entry.id] ? new Date(state.checked[entry.id]).getTime() : NaN;
    if (!Number.isFinite(checkedMs)) reasons.push('never_checked');
    else if (checkedMs < staleCutoff) reasons.push('stale');
    if (reasons.length === 0) continue;
    const priority = reasons.includes('flagged')
      ? 0
      : reasons.includes('bounced')
        ? 1
        : reasons.includes('never_checked')
          ? 2
          : 3;
    scored.push({ entry, reasons, priority });
  }
  return scored
    .sort((a, b) => a.priority - b.priority || a.entry.id.localeCompare(b.entry.id))
    .slice(0, args.limit);
}

async function fetchContactPage(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, reason: 'bad_url' };
  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err?.name;
    return { ok: false, reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' };
  }
  if (!res.ok) return { ok: false, reason: `http_${res.status}` };
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('html') && !contentType.includes('xml')) {
    return { ok: false, reason: 'not_html' };
  }
  const finalUrl = res.url || url;
  if (normalizedHost(finalUrl) !== normalizedHost(url)) {
    return { ok: false, reason: 'offsite_redirect' };
  }
  let html = await res.text();
  if (html.length > PAGE_MAX_CHARS) html = html.slice(0, PAGE_MAX_CHARS);
  return { ok: true, html, finalUrl };
}

function buildPrompt({ entry, pageUrl, snippets }) {
  return [
    'You are verifying the official public contact e-mail for a Philippine government office.',
    `Office: ${entry.officeName || entry.id}`,
    `Page: ${pageUrl}`,
    'Below are the e-mail addresses found on that page, each with surrounding text from the page.',
    'Choose the single best general-purpose, role-based official contact address.',
    'Prefer shared inboxes (info@, contact@, complaints@, feedback@, actioncenter@, osec@) over named individuals.',
    'Return ONLY JSON with these keys: {"email": "<one of the addresses listed below>", "quote": "<the exact sentence from the surrounding text where that address appears>"}.',
    'The quote must be copied verbatim from the surrounding text and include the address.',
    'Never invent an address. If none of the listed addresses fits, return the most general one listed.',
    '',
    ...snippets.map((snippet) => `### ${snippet.email}\n${snippet.snippet}`),
  ].join('\n');
}

async function pickContactWithGemini({ apiKey, model, prompt }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { email: { type: 'STRING' }, quote: { type: 'STRING' } },
        required: ['email', 'quote'],
      },
    },
  };
  let lastError = 'unknown';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      });
      if (res.status === 429 || res.status >= 500) {
        lastError = `http_${res.status}`;
        await sleep(3_000 * attempt);
        continue;
      }
      if (!res.ok) return { ok: false, reason: `http_${res.status}` };
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((part) => part?.text || '')
        .join('');
      const parsed = JSON.parse(text);
      if (typeof parsed?.email !== 'string' || typeof parsed?.quote !== 'string') {
        return { ok: false, reason: 'gemini_shape' };
      }
      return { ok: true, email: parsed.email, quote: parsed.quote };
    } catch (err) {
      if (err instanceof SyntaxError) return { ok: false, reason: 'gemini_unparseable' };
      const name = err?.name;
      lastError = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
    }
  }
  return { ok: false, reason: lastError };
}

/**
 * True when the failure is Gemini itself (rate limit, upstream 5xx, transport, or a bad
 * key/model) rather than a per-page quirk. Two of these in a row mean the next candidate will
 * fail the same way, so the batch stops instead of hammering the shared API.
 */
function isGeminiUnavailableFailure(outcome) {
  if (!outcome || outcome.kind !== 'failed') return false;
  const reason = String(outcome.reason || '');
  if (!reason.startsWith('gemini_')) return false;
  return reason !== 'gemini_shape' && reason !== 'gemini_unparseable';
}

async function checkEntry({ entry, apiKey, model, mxCache }) {
  const page = await fetchContactPage(entry.contactPageUrl);
  if (!page.ok) return { kind: 'failed', reason: page.reason };

  const pageText = htmlToText(page.html);
  const found = extractEmailsFromHtml(page.html);
  const currentEmail = String(entry.email || '').trim().toLowerCase();
  if (found.length === 0) return { kind: 'no_candidate', reason: 'no_email_on_page' };

  const usable = [];
  for (const email of found) {
    const domain = email.slice(email.lastIndexOf('@') + 1);
    const mx = await hasMx(domain, mxCache);
    if (mx === false) continue;
    usable.push(email);
  }
  if (usable.length === 0) return { kind: 'no_candidate', reason: 'no_mx_records' };
  if (usable.length === 1 && usable[0] === currentEmail) {
    return { kind: 'unchanged', reason: 'current_email_listed' };
  }

  const snippets = extractEmailSnippets(page.html, usable).map((snippet) => ({
    email: snippet.email,
    snippet: snippet.snippet.slice(0, SNIPPET_MAX_CHARS),
  }));
  if (snippets.length === 0) return { kind: 'no_candidate', reason: 'no_snippets' };

  const picked = await pickContactWithGemini({
    apiKey,
    model,
    prompt: buildPrompt({ entry, pageUrl: page.finalUrl, snippets }),
  });
  if (!picked.ok) return { kind: 'failed', reason: `gemini_${picked.reason}` };

  const guard = evaluateContactCandidate({
    email: picked.email,
    quote: picked.quote,
    pageText,
    pageHtml: page.html,
  });
  if (!guard.ok) return { kind: 'rejected', reason: guard.reason };
  if (!usable.includes(guard.email)) return { kind: 'rejected', reason: 'email_without_mx' };

  if (guard.email === currentEmail) {
    return { kind: 'unchanged', reason: 'confirmed_current_email', quote: guard.quote };
  }
  return { kind: 'change', email: guard.email, quote: guard.quote, sourceUrl: page.finalUrl };
}

function buildPrBody(changes, today) {
  const lines = [
    `## Agency contact refresh (${today})`,
    '',
    `The weekly contact check found ${changes.length} address change(s) on the configured official contact pages. Merging this PR updates \`data/agency-contacts.json\` and the generated \`lib/reportDispatch/recipients.data.ts\` that the app compiles in.`,
    '',
  ];
  for (const change of changes) {
    lines.push(`### ${change.entry.id} — ${change.entry.officeName || change.entry.id}`);
    lines.push('');
    lines.push(`- **Old:** \`${change.entry.email}\``);
    lines.push(`- **New:** \`${change.outcome.email}\``);
    lines.push(`- **Source:** ${change.outcome.sourceUrl}`);
    lines.push(`- **Quote:** "${change.outcome.quote}"`);
    lines.push('');
  }
  lines.push(
    'Every new address passed the verbatim guardrail: it is one of the addresses extracted from the source page and the quote is a substring of the page\u2019s visible text. A failed guardrail changes nothing. Close this PR if a change looks wrong.'
  );
  return lines.join('\n');
}

function writeSummary(results, footer) {
  const lines = ['## Agency contacts refresh', '', footer, '', `Candidates checked: ${results.length}`, ''];
  if (results.length > 0) {
    lines.push('| Entry | Why | Outcome |', '|---|---|---|');
    for (const result of results) {
      lines.push(
        `| ${result.id} | ${result.reasons.join(', ')} | ${result.outcome.kind}${
          result.outcome.reason ? ` (${result.outcome.reason})` : ''
        } |`
      );
    }
    lines.push('');
  }
  const summary = lines.join('\n');
  console.log(summary);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    try {
      writeFileSync(summaryPath, `${summary}\n`, { encoding: 'utf8', flag: 'a' });
    } catch (err) {
      log(`step_summary_write_failed err=${err?.name || 'unknown'}`);
    }
  }
}

function runCommand(command, args) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit' });
}

async function main() {
  const args = parseArgs();
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const state = loadState();
  const bounces = await fetchSupabaseBounces();
  log(bounces.note);

  const bounceEmails = new Set(
    bounces.rows
      .map((row) => String(row?.agency_email || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const candidates = selectCandidates(registry, state, bounceEmails, args);
  if (candidates.length === 0) {
    log('done candidates=0 changes=0');
    writeSummary([], `${bounces.note}\n\nNo registry entry is due for a check.`);
    return;
  }

  const apiKey = (process.env.GEMINI_CONTACTS_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_CONTACTS_MODEL || '').trim() || GEMINI_DEFAULT_MODEL;
  if (!apiKey) {
    log(`skipped reason=no_api_key candidates=${candidates.length}`);
    writeSummary(
      [],
      `${bounces.note}\n\n\`GEMINI_CONTACTS_API_KEY\` / \`GEMINI_API_KEY\` is not configured, so nothing was checked.`
    );
    return;
  }

  const mxCache = new Map();
  const results = [];
  const changes = [];
  const checkedAtIso = new Date().toISOString();
  let consecutiveGeminiFailures = 0;
  let stoppedEarly = false;
  for (const candidate of candidates) {
    const outcome = await checkEntry({ entry: candidate.entry, apiKey, model, mxCache });
    state.checked[candidate.entry.id] = checkedAtIso;
    results.push({ id: candidate.entry.id, reasons: candidate.reasons, outcome });
    log(
      `id=${candidate.entry.id} reason=${candidate.reasons.join(',')} outcome=${outcome.kind}${
        outcome.reason ? ` detail=${outcome.reason}` : ''
      }`
    );
    if (outcome.kind === 'change') changes.push({ entry: candidate.entry, outcome });
    consecutiveGeminiFailures = isGeminiUnavailableFailure(outcome)
      ? consecutiveGeminiFailures + 1
      : 0;
    if (consecutiveGeminiFailures >= GEMINI_MAX_CONSECUTIVE_UNAVAILABLE) {
      stoppedEarly = true;
      log(
        `stopped reason=gemini_unavailable checked=${results.length} remaining=${
          candidates.length - results.length
        }`
      );
      break;
    }
    await sleep(DELAY_BETWEEN_CANDIDATES_MS);
  }
  saveState(state);
  const stoppedNote = stoppedEarly
    ? '\n\nThe batch stopped early because Gemini was unavailable; unchecked entries stay due for the next run.'
    : '';

  if (changes.length === 0) {
    log(`done candidates=${candidates.length} changes=0`);
    writeSummary(results, `${bounces.note}\n\nNo address changes found.${stoppedNote}`);
    return;
  }

  const today = checkedAtIso.slice(0, 10);
  const prBody = buildPrBody(changes, today);
  if (args.dryRun) {
    log(`dry_run changes=${changes.length}`);
    console.log('\n--- dry-run: proposed changes ---');
    console.log(prBody);
    writeSummary(
      results,
      `${bounces.note}\n\nDry run: ${changes.length} proposed change(s) printed to the log; nothing was written.${stoppedNote}`
    );
    return;
  }

  for (const change of changes) {
    change.entry.email = change.outcome.email;
    change.entry.status = 'active';
    change.entry.source = {
      url: change.outcome.sourceUrl,
      quote: change.outcome.quote,
      checkedAt: today,
    };
  }
  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  runCommand(process.execPath, [generatorPath]);

  const branch = `agency-contacts/auto-${today}`;
  const title = `chore(agency-contacts): refresh agency contacts (${today})`;
  try {
    runCommand('git', ['checkout', '-B', branch]);
    runCommand('git', ['add', 'data/agency-contacts.json', 'lib/reportDispatch/recipients.data.ts']);
    runCommand('git', ['commit', '-m', title]);
    runCommand('git', ['push', '--force', '-u', 'origin', branch]);
    runCommand('gh', [
      'pr',
      'create',
      '--base',
      'main',
      '--head',
      branch,
      '--title',
      title,
      '--body',
      prBody,
    ]);
  } catch (err) {
    log(`pr_failed err=${err?.name || 'unknown'}`);
    console.error(
      'agency-contacts: could not open the pull request. Check that Actions may create pull requests (Settings > Actions > General) and that GH_TOKEN is set.'
    );
    process.exitCode = 1;
    writeSummary(
      results,
      `${bounces.note}\n\nAddress changes were found but the pull request could not be opened.${stoppedNote}`
    );
    return;
  }
  log(`done candidates=${candidates.length} changes=${changes.length} branch=${branch}`);
  writeSummary(
    results,
    `${bounces.note}\n\nOpened PR from branch \`${branch}\` with ${changes.length} change(s).${stoppedNote}`
  );
}

main().catch((err) => {
  console.error('agency-contacts: unexpected failure:', err);
  process.exitCode = 1;
});





