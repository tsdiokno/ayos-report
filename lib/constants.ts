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
// Preferred size; the compressor stops as soon as it fits.
export const IMAGE_UPLOAD_TARGET_BYTES = 110 * 1024;
// Enforced ceiling. Must stay under MAX_PRESIGN_IMAGE_BYTES and leave room for
// the analysis frame inside API_BODY_LIMITS.REPORT_BYTES on the inline path.
export const IMAGE_UPLOAD_HARD_MAX_BYTES = 150 * 1024;
export const IMAGE_UPLOAD_SCALE_LADDER = [1200, 960] as const;
export const IMAGE_UPLOAD_QUALITY_LADDER = [0.55, 0.45] as const;
export const MAX_PRESIGN_IMAGE_BYTES = 200 * 1024; // Hard upload cap per image

// Bounded vision-analysis frame (sent to /api/gemini/analyze-photo and reused
// as the moderation frame at submit). Far smaller than the uploaded photo.
export const IMAGE_ANALYSIS_MAX_PX = 448;
export const IMAGE_ANALYSIS_TARGET_BYTES = 40 * 1024;
export const IMAGE_ANALYSIS_HARD_MAX_BYTES = 46 * 1024;
// Hard cap on the serialized data URL: keeps the analyze-photo request body
// well under API_BODY_LIMITS.ANALYZE_PHOTO_BYTES.
export const IMAGE_ANALYSIS_MAX_DATA_URL_CHARS = 64 * 1024;
export const IMAGE_ANALYSIS_SCALE_LADDER = [448, 384, 320, 256] as const;
export const IMAGE_ANALYSIS_QUALITY_LADDER = [0.6, 0.45] as const;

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
  // Bounded analysis frame plus JSON/token overhead. Derived from
  // IMAGE_ANALYSIS_MAX_DATA_URL_CHARS so the field cap and body cap cannot drift.
  ANALYZE_PHOTO_BYTES: IMAGE_ANALYSIS_MAX_DATA_URL_CHARS + 24 * 1024,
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
// Stage 2 storage failure. R2 is the end storage for photos, so this blocks the
// flow until the upload succeeds rather than silently embedding an inline image.
export const PHOTO_UPLOAD_FAILED_MESSAGE =
  'Photo upload was interrupted. Please retry.';
// Seconds the destructive delete-view confirmation stays disabled before it can be confirmed.
export const DELETE_FILTER_PRESET_COOLDOWN_SECONDS = 5;

// Server-only Gemini model ID (read only in server modules; never expose via NEXT_PUBLIC_*).
// Override with GEMINI_MODEL in .env.local. Falls back to the previously hardcoded ID.
export const GEMINI_MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';
// Used once when the primary model keeps returning HTTP 503. Override with GEMINI_FALLBACK_MODEL.
export const GEMINI_FALLBACK_MODEL =
  (process.env.GEMINI_FALLBACK_MODEL || '').trim() || 'gemini-3.8-flash';
// Photo-analysis (vision) calls default to the lighter flash model: cheaper, faster,
// and far less likely to time out on mobile uploads. Override with GEMINI_VISION_MODEL
// and GEMINI_VISION_FALLBACK_MODEL.
export const GEMINI_VISION_MODEL =
  (process.env.GEMINI_VISION_MODEL || '').trim() || GEMINI_FALLBACK_MODEL;
// The vision fallback must stay a light, vision-capable model. It defaults to the primary
// vision model (a fresh attempt) and must never default to GEMINI_MODEL: the heavy text
// model is slower and more likely to 503 than the model it is supposed to rescue.
export const GEMINI_VISION_FALLBACK_MODEL =
  (process.env.GEMINI_VISION_FALLBACK_MODEL || '').trim() || GEMINI_VISION_MODEL;

// OpenRouter free-model fallback for the SAME combined photo-analysis call (safety/spam
// status + category + description + visual environment). It is opt-in: the extra ladder
// step only exists when OPENROUTER_API_KEY is set. Free endpoints are rate limited (50
// requests/day, or 1000/day once the account has purchased >= 10 credits), so this is a
// last-resort step after every Gemini attempt has failed.
export const OPENROUTER_VISION_MODEL =
  (process.env.OPENROUTER_VISION_MODEL || '').trim() || 'nvidia/nemotron-3.5-super-vl:free';
export const OPENROUTER_CHAT_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_VISION_MAX_TOKENS = 250;

// One wall-clock budget for the whole vision ladder (server side). Every attempt is
// aborted when its slice expires, so the Worker never keeps paying for a hung request.
export const VISION_TOTAL_BUDGET_MS = 12_000;
// Per-attempt slices: two tries on the primary vision model, then the fallback model.
export const VISION_STEP_TIMEOUTS_MS = [4_000, 3_000, 2_500] as const;
// Nominal slice for the optional OpenRouter step. The runner clips every attempt to the
// time actually left in the budget, so a fast-503 Gemini outage leaves this step close to
// its full slice, while a slow-timeout outage leaves little or nothing and the step is
// skipped instead of overrunning the budget.
export const VISION_OPENROUTER_TIMEOUT_MS = 5_000;
export const VISION_ATTEMPT_BACKOFF_MS = 350;
// Extra headroom on the SDK's own HTTP timeout so our deadline always fires first.
export const VISION_HTTP_BACKSTOP_EXTRA_MS = 1_500;

// Client-side analyze-photo budget. Wider than the server budget so a slow ladder still
// gets to answer over the network before the browser gives up.
export const ANALYZE_PHOTO_CLIENT_TIMEOUT_MS = 14_000;
// Total request passes. One automatic re-check rides out a short upstream blip; the
// manual "Check photo again" action remains the last resort.
export const ANALYZE_PHOTO_CLIENT_RETRY_ATTEMPTS = 2;
export const ANALYZE_PHOTO_CLIENT_RETRY_BACKOFF_MS = 1_200;

