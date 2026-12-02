export const DEFAULT_PH_COORDS = {
  lat: 14.5995,
  lng: 120.9842,
} as const;

// Public Carto key (browser-visible by design, sent as a `key` query parameter on the vector style URL).
const CARTO_API_KEY = (process.env.NEXT_PUBLIC_CARTO_API_KEY || '').trim();
// Empty when no key is configured; the map hook then falls back to OSM raster tiles.
export const CARTO_VECTOR_STYLE_URL = CARTO_API_KEY
  ? `https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json?key=${encodeURIComponent(CARTO_API_KEY)}`
  : '';
export const CARTO_ATTRIBUTION = '© OpenStreetMap contributors © CARTO';
export const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const PROTOMAPS_ATTRIBUTION = 'Protomaps © OpenStreetMap';

export const MAP_PIN_COLORS = {
  accent: '#ed8008',
  neutralLight: '#F0EDE5',
  neutralShadow: 'rgba(26,26,24,0.35)',
} as const;

export const IMAGE_UPLOAD_MAX_PX = 1200;
export const IMAGE_UPLOAD_QUALITY = 0.75;
export const IMAGE_UPLOAD_TARGET_BYTES = 150 * 1024; // < 150 KB target
export const MAX_PRESIGN_IMAGE_BYTES = 200 * 1024; // Hard upload cap per image

export const ARCHIVE_COMPACT_MAX_PX = 480;
export const ARCHIVE_COMPACT_QUALITY = 0.6;
export const ARCHIVE_COMPACT_AGE_DAYS = 90;

export const DEFAULT_SYSTEM_LIMITS = {
  maxDailyReports: 250,
  maxStorageBytes: 8_589_934_592, // 8 GB ceiling safely under 10 GB free tier
  maxReportsPerIp24h: 3,
  forceReadOnly: false,
} as const;

export const DEFAULT_SPIKE_PROTECTION_CONFIG = {
  windowMinutes: 10,
  burstWritesThreshold: 20,
  distinctIpThreshold: 8,
  softDailyRatio: 0.75,
  softStorageRatio: 0.85,
  rejectionWindowThreshold: 15,
} as const;

export const REPORT_DESCRIPTION_MAX_LENGTH = 280;
export const NEAR_ME_RADIUS_KM = 8;
export const DEFAULT_FIX_QUORUM = 6;

export const API_BODY_LIMITS = {
  REPORT_BYTES: 384 * 1024, // 384 KB (single compressed photo + metadata)
  FIX_BYTES: 384 * 1024, // 384 KB
  VERIFY_BYTES: 16 * 1024, // 16 KB
  PRESIGN_BYTES: 8 * 1024, // 8 KB
} as const;

export const API_RATE_LIMITS = {
  CREATE_REPORT: { max: 10, windowMs: 5 * 60_000 },
  FIX_REPORT: { max: 20, windowMs: 60_000 },
  VERIFY_REPORT: { max: 30, windowMs: 60_000 },
  PER_REPORT_BURST: { max: 3, retryAfterSeconds: 1800 },
} as const;

export const ALIAS_PLACEHOLDER = 'e.g., QC_Commuter';
export const ALIAS_REQUIRED_MESSAGE =
  'A username or alias (at least 2 characters) is required.';
export const ALIAS_INVALID_MESSAGE =
  'Please enter a valid name or alias (at least 2 characters).';
export const ALIAS_NON_ANON_INVALID_MESSAGE =
  'Please enter a valid name or alias (at least 2 characters, not "Anonymous").';
export const TERMINAL_BLOCK_FALLBACK_MESSAGE =
  'This submission cannot be accepted due to safety policy restrictions.';
export const AI_PHOTO_CHECK_UNAVAILABLE_MESSAGE =
  "We couldn't check your photo right now. Please try again in a few minutes.";
// Seconds the destructive delete-view confirmation stays disabled before it can be confirmed.
export const DELETE_FILTER_PRESET_COOLDOWN_SECONDS = 5;

// Server-only Gemini model ID (read only in server modules; never expose via NEXT_PUBLIC_*).
// Override with GEMINI_MODEL in .env.local. Falls back to the previously hardcoded ID.
export const GEMINI_MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';
// Used once when the primary model keeps returning HTTP 503. Override with GEMINI_FALLBACK_MODEL.
export const GEMINI_FALLBACK_MODEL =
  (process.env.GEMINI_FALLBACK_MODEL || '').trim() || 'gemini-3.8-flash';

// Default Workers AI vision model for IMAGE_VISION_PROVIDER="workers-ai".
// WORKERS_AI_VISION_MODEL overrides it; the override is read at call time (not module load)
// so a variable change takes effect without a rebuild.
export const WORKERS_AI_VISION_MODEL_DEFAULT = '@cf/meta/llama-3.2-11b-vision-instruct';


