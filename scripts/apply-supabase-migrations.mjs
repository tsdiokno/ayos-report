#!/usr/bin/env node
/**
 * Applies pending `supabase/migrations/*.sql` files, in filename order, to the hosted
 * Supabase Postgres database and records each applied file in
 * `public.schema_migration_files`.
 *
 * Why not `supabase db push`: these migrations predate the Supabase CLI and were historically
 * applied by hand in the SQL Editor, so the CLI's own history table is empty and `db push`
 * would try to replay every file from 0001. This runner instead treats a file as already
 * applied when the `public.schema_migrations` name it inserts is present (every file except
 * the idempotent `0013_fix_evidence.sql`), then tracks files it applies going forward.
 *
 * Requires SUPABASE_DB_URL: Supabase dashboard → Project Settings → Database → Connection
 * string → URI (use the Session pooler URI so it works from IPv4-only CI runners).
 *
 * Usage (also run by `.github/workflows/ci-deploy.yml` on push to main):
 *   SUPABASE_DB_URL="postgresql://..." node scripts/apply-supabase-migrations.mjs
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(root, 'supabase', 'migrations');
const dbUrl = (process.env.SUPABASE_DB_URL || '').trim();

function fail(message) {
  console.error(`apply-supabase-migrations: ${message}`);
  process.exit(1);
}

/** Builds a readable message for a pg/Node connection error (including AggregateError). */
function describeError(error) {
  if (!error) return 'unknown error';
  if (typeof error === 'string') return error;
  const parts = [];
  if (error.message) parts.push(error.message);
  if (error.code) parts.push(`code=${error.code}`);
  if (error.errno) parts.push(`errno=${error.errno}`);
  if (error.syscall) parts.push(`syscall=${error.syscall}`);
  if (error.address) parts.push(`address=${error.address}`);
  if (error.port) parts.push(`port=${error.port}`);
  if (Array.isArray(error.errors) && error.errors.length > 0) {
    for (const inner of error.errors) parts.push(`[${describeError(inner)}]`);
  }
  return parts.length > 0 ? parts.join(' ') : String(error);
}

function connectionHint() {
  try {
    const host = new URL(dbUrl).hostname.toLowerCase();
    if (host.startsWith('db.') && host.endsWith('.supabase.co')) {
      return (
        ' Hint: the direct db.<project-ref>.supabase.co host is IPv6-only, which GitHub-hosted ' +
        'runners cannot reach. Use the Session pooler URI instead (Project Settings → Database → ' +
        'Connection string → Session pooler: aws-0-<region>.pooler.supabase.com, user postgres.<project-ref>).'
      );
    }
  } catch {
    // Not a parseable URL; let the pg error speak for itself.
  }
  return '';
}

/** Drops `sslmode` so the explicit `ssl` option always wins (avoids verify-full cert failures). */
function normalizeDbUrl(raw) {
  try {
    const url = new URL(raw);
    url.searchParams.delete('sslmode');
    url.searchParams.delete('ssl');
    return url.toString();
  } catch {
    return raw;
  }
}

if (!dbUrl) {
  fail(
    'SUPABASE_DB_URL is required. Add the Supabase Postgres connection string as a ' +
      'repository secret (Project Settings → Database → Connection string → URI, Session pooler).'
  );
}

/** Names a migration file declares in `public.schema_migrations` (used to detect manual runs). */
function extractDeclaredNames(sql) {
  const names = [];
  const statements = sql.match(/INSERT INTO public\.schema_migrations[\s\S]*?;/gi) || [];
  for (const statement of statements) {
    const values = statement.match(/VALUES([\s\S]*)/i);
    if (!values) continue;
    for (const match of values[1].matchAll(/\(\s*\d+\s*,\s*'([^']+)'\s*\)/g)) {
      names.push(match[1]);
    }
  }
  return names;
}

async function tableExists(client, qualifiedName) {
  const result = await client.query('select to_regclass($1) as t', [qualifiedName]);
  return Boolean(result.rows[0]?.t);
}

async function main() {
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  const client = new pg.Client({
    connectionString: normalizeDbUrl(dbUrl),
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 20_000,
  });
  try {
    await client.connect();
  } catch (error) {
    fail(`could not connect to Supabase Postgres: ${describeError(error)}.${connectionHint()}`);
  }

  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS public.schema_migration_files (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    );

    const loggedRows = await client.query('select filename from public.schema_migration_files');
    const logged = new Set(loggedRows.rows.map((row) => row.filename));

    const recordedNames = new Set();
    if (await tableExists(client, 'public.schema_migrations')) {
      const nameRows = await client.query('select name from public.schema_migrations');
      for (const row of nameRows.rows) recordedNames.add(row.name);
    }

    let applied = 0;
    let detected = 0;
    let skipped = 0;

    for (const filename of files) {
      if (logged.has(filename)) {
        skipped += 1;
        continue;
      }
      const sql = readFileSync(join(migrationsDir, filename), 'utf-8');
      const declaredNames = extractDeclaredNames(sql);
      const alreadyApplied =
        declaredNames.length > 0 && declaredNames.every((name) => recordedNames.has(name));

      if (alreadyApplied) {
        await client.query(
          'insert into public.schema_migration_files (filename) values ($1) on conflict do nothing',
          [filename]
        );
        console.log(`apply-supabase-migrations: ${filename} already applied (detected)`);
        detected += 1;
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'insert into public.schema_migration_files (filename) values ($1) on conflict do nothing',
          [filename]
        );
        await client.query('COMMIT');
        console.log(`apply-supabase-migrations: applied ${filename}`);
        applied += 1;
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`${filename} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    console.log(
      `apply-supabase-migrations: done applied=${applied} detected=${detected} skipped=${skipped}`
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => fail(describeError(error)));
