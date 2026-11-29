import { AwsClient } from 'aws4fetch';
import { resolvePublicAssetUrl } from './assetUrl';
import { MAX_PRESIGN_IMAGE_BYTES } from './constants';

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint: string;
}

const globalForR2 = globalThis as unknown as {
  __civicReporterR2Client?: { key: string; client: AwsClient };
};

function getR2Config(): R2Config | null {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }

  const endpointOverride = (process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
  const endpoint = endpointOverride || `https://${accountId}.r2.cloudflarestorage.com`;

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint,
  };
}

export function isR2Configured(): boolean {
  return Boolean(getR2Config());
}

function getR2Client(cfg: R2Config): AwsClient {
  const cacheKey = `${cfg.accountId}:${cfg.accessKeyId}:${cfg.bucketName}`;
  if (globalForR2.__civicReporterR2Client?.key === cacheKey) {
    return globalForR2.__civicReporterR2Client.client;
  }
  const client = new AwsClient({
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
  globalForR2.__civicReporterR2Client = { key: cacheKey, client };
  return client;
}

function buildObjectUrl(cfg: R2Config, key: string): string {
  const normalizedKey = key.replace(/^\/+/, '');
  return `${cfg.endpoint}/${encodeURIComponent(cfg.bucketName)}/${normalizedKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')}`;
}

export function mintMediaObjectKey(folder: 'reports' | 'fixes'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${folder}/${Date.now()}-${rand}.webp`;
}

export interface PresignedUploadTarget {
  key: string;
  uploadUrl: string;
  publicUrl: string;
  contentType: string;
  maxBytes: number;
  expiresIn: number;
}

/**
 * Generates a short-lived S3-compatible presigned PUT URL for Cloudflare R2.
 * Throws if R2 credentials are absent.
 */
export async function createPresignedPutUrl(params: {
  key: string;
  contentType?: string;
  expiresSeconds?: number;
}): Promise<PresignedUploadTarget> {
  const cfg = getR2Config();
  if (!cfg) {
    throw new Error('Cloudflare R2 credentials are not configured.');
  }

  const contentType = params.contentType || 'image/webp';
  const expiresIn = Math.min(300, Math.max(30, params.expiresSeconds ?? 120));
  const objectUrl = new URL(buildObjectUrl(cfg, params.key));
  objectUrl.searchParams.set('X-Amz-Expires', String(expiresIn));

  const client = getR2Client(cfg);
  const signedRequest = await client.sign(objectUrl.toString(), {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
    },
    aws: {
      signQuery: true,
    },
  });

  return {
    key: params.key,
    uploadUrl: signedRequest.url,
    publicUrl: resolvePublicAssetUrl(params.key),
    contentType,
    maxBytes: MAX_PRESIGN_IMAGE_BYTES,
    expiresIn,
  };
}

/**
 * Fetches an object from Cloudflare R2 via signed S3 GET, preserving Range and ETag headers.
 */
export async function getR2Object(
  key: string,
  incomingHeaders?: Headers
): Promise<Response | null> {
  const cfg = getR2Config();
  if (!cfg) return null;

  const forwardHeaders = new Headers();
  if (incomingHeaders) {
    const range = incomingHeaders.get('range');
    if (range) forwardHeaders.set('Range', range);
    const ifNoneMatch = incomingHeaders.get('if-none-match');
    if (ifNoneMatch) forwardHeaders.set('If-None-Match', ifNoneMatch);
    const ifModifiedSince = incomingHeaders.get('if-modified-since');
    if (ifModifiedSince) forwardHeaders.set('If-Modified-Since', ifModifiedSince);
  }

  const client = getR2Client(cfg);
  return client.fetch(buildObjectUrl(cfg, key), {
    method: 'GET',
    headers: forwardHeaders,
  });
}

/**
 * Uploads or overwrites an object directly in Cloudflare R2 (feeds & 90-day compacted media).
 */
export async function putR2Object(params: {
  key: string;
  body: string | ArrayBuffer | Uint8Array;
  contentType: string;
  cacheControl?: string;
}): Promise<boolean> {
  const cfg = getR2Config();
  if (!cfg) return false;

  const client = getR2Client(cfg);
  const headers: Record<string, string> = {
    'Content-Type': params.contentType,
  };
  if (params.cacheControl) {
    headers['Cache-Control'] = params.cacheControl;
  }

  const payloadBody: BodyInit =
    params.body instanceof Uint8Array
      ? params.body.slice().buffer
      : params.body;

  const res = await client.fetch(buildObjectUrl(cfg, params.key), {
    method: 'PUT',
    headers,
    body: payloadBody,
  });

  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new Error(`R2 PUT failed (${res.status}) for ${params.key}: ${msg.slice(0, 200)}`);
  }

  return true;
}

/**
 * Deletes an object from Cloudflare R2 (used for non-CSAM draft cleanup and public takedown scrub).
 */
export async function deleteR2Object(key: string): Promise<boolean> {
  const cfg = getR2Config();
  if (!cfg) return false;

  const client = getR2Client(cfg);
  const res = await client.fetch(buildObjectUrl(cfg, key), {
    method: 'DELETE',
  });
  return res.ok || res.status === 204 || res.status === 404;
}

/**
 * Copies an object from a public R2 key into a private `quarantine/csam/...` key,
 * computes cryptographic SHA-256 / SHA-512 digests, and deletes the public object.
 */
export async function quarantineR2Object(params: {
  sourceKey: string;
  quarantineKey: string;
}): Promise<{
  quarantined: boolean;
  publicDeleted: boolean;
  bytes: number;
  contentType: string;
  sha256: string | null;
  sha512: string | null;
}> {
  const cfg = getR2Config();
  if (!cfg) {
    return {
      quarantined: false,
      publicDeleted: false,
      bytes: 0,
      contentType: 'application/octet-stream',
      sha256: null,
      sha512: null,
    };
  }

  const upstream = await getR2Object(params.sourceKey).catch(() => null);
  if (!upstream || !upstream.ok) {
    const deleted = await deleteR2Object(params.sourceKey).catch(() => false);
    return {
      quarantined: false,
      publicDeleted: deleted,
      bytes: 0,
      contentType: 'application/octet-stream',
      sha256: null,
      sha512: null,
    };
  }

  const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
  const buf = Buffer.from(await upstream.arrayBuffer());
  const { createHash } = await import('node:crypto');
  const sha256 = createHash('sha256').update(buf).digest('hex').toLowerCase();
  const sha512 = createHash('sha512').update(buf).digest('hex').toLowerCase();

  let quarantined = false;
  try {
    quarantined = await putR2Object({
      key: params.quarantineKey,
      body: new Uint8Array(buf),
      contentType,
      cacheControl: 'private, no-store, max-age=0',
    });
  } catch (err) {
    console.error('Failed to copy R2 object to quarantine prefix:', err);
  }

  const publicDeleted = await deleteR2Object(params.sourceKey).catch(() => false);
  return {
    quarantined,
    publicDeleted,
    bytes: buf.byteLength,
    contentType,
    sha256,
    sha512,
  };
}

