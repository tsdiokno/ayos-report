import { z } from 'zod';
import {
  ISSUE_CATEGORIES,
  REPORT_LOCATION_SOURCES,
  REVERSE_GEOCODE_ROAD_CLASSES,
} from '@/lib/types';
import { ADDRESS_SEARCH_MIN_CHARS, IMAGE_ANALYSIS_MAX_DATA_URL_CHARS } from '@/lib/constants';
import { REDACTION_SKIP_REASONS, REDACTION_TREATMENTS } from '@/lib/photoRedaction/types';
import { MAX_IMAGE_DATA_URL_LENGTH, SAFE_ID_REGEX } from '@/lib/security';

const SafeIdSchema = z.string().trim().regex(SAFE_ID_REGEX, 'Invalid identifier.');
const BoundedImageStringSchema = z
  .string()
  .trim()
  .max(MAX_IMAGE_DATA_URL_LENGTH, 'Image payload exceeds maximum allowed size.');
const BoundedTokenSchema = z.string().trim().max(2048);
const R2MediaKeySchema = z
  .string()
  .trim()
  .regex(/^(reports|fixes)\/[a-zA-Z0-9._-]{4,160}\.(webp|jpg|jpeg|png)$/i, 'Invalid media key.');

export const CreateReportRequestSchema = z
  .object({
    id: SafeIdSchema.optional(),
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().max(300).optional(),
    category: z.string().trim().min(1),
    primaryAgency: z.string().trim().min(1),
    agencyRationale: z.string().trim().max(500).optional(),
    severity: z.enum(['low', 'moderate', 'high', 'critical']).optional(),
    location: z.object({
      street: z.string().trim().max(160).optional(),
      barangay: z.string().trim().max(120).optional(),
      city: z.string().trim().max(120).optional(),
      // PSGC adm3 code from the client's boundary resolution; opaque to the server, used only
      // as the jurisdiction routing key for the future agency-inbox table.
      cityCode: z
        .string()
        .trim()
        .max(24)
        .regex(/^[A-Za-z0-9_-]+$/, 'Invalid city code.')
        .optional(),
      province: z.string().trim().max(120).optional(),
      regionId: z.string().trim().max(64).optional(),
      region: z.string().trim().max(120).optional(),
      landmark: z.string().trim().max(160).optional(),
      coordinates: z.object({
        lat: z.number().finite(),
        lng: z.number().finite(),
      }),
      roadClass: z.enum(REVERSE_GEOCODE_ROAD_CLASSES).optional(),
      // Provenance for triage: how the pin was produced, plus the accuracy the acquisition
      // reported. Both optional on purpose, so an older client simply omits them.
      source: z.enum(REPORT_LOCATION_SOURCES).optional(),
      accuracyMeters: z.number().int().nonnegative().max(100_000).optional(),
    }),
    imageUrl: BoundedImageStringSchema.min(1, 'Please upload a photo of the issue.'),
    secondaryImageUrl: BoundedImageStringSchema.optional(),
    imageThumbnailUrl: BoundedImageStringSchema.optional(),
    moderationImageDataUrl: BoundedImageStringSchema.optional(),
    secondaryModerationImageDataUrl: BoundedImageStringSchema.optional(),
    r2Key: R2MediaKeySchema.optional(),
    csamProbeToken: BoundedTokenSchema.optional(),
    photoClearanceToken: BoundedTokenSchema.optional(),
    draftDeleteToken: BoundedTokenSchema.optional(),
    imageSizeKb: z.number().nonnegative().optional(),
    imageBytes: z.number().int().nonnegative().max(1_000_000).optional(),
    secondaryImageBytes: z.number().int().nonnegative().max(1_000_000).optional(),
    anonymousAlias: z.string().trim().max(64).optional(),
    clientId: SafeIdSchema.optional(),
    registeredUsername: z.string().trim().max(64).optional(),
    turnstileToken: z.string().trim().max(4096).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.secondaryImageUrl || data.secondaryModerationImageDataUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imageUrl'],
        message: 'Only 1 photo is allowed per submission.',
      });
    }
    const text = (data.description || data.title || '').trim();
    if (!text) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['description'],
        message: 'Please enter a short description of the problem.',
      });
    }
  });

export const FixReportRequestSchema = z.object({
  clientId: SafeIdSchema.optional(),
  hasPhoto: z.boolean().optional(),
  photoDataUrl: BoundedImageStringSchema.optional(),
  moderationImageDataUrl: BoundedImageStringSchema.optional(),
  imageBytes: z.number().int().nonnegative().max(1_000_000).optional(),
  r2Key: R2MediaKeySchema.optional(),
  csamProbeToken: BoundedTokenSchema.optional(),
  photoClearanceToken: BoundedTokenSchema.optional(),
  draftDeleteToken: BoundedTokenSchema.optional(),
  /** Raw photo provenance; the server derives the deterministic evidence tier privately. */
  photoMeta: z
    .object({
      exifGps: z
        .object({ lat: z.number().finite(), lng: z.number().finite() })
        .optional(),
      capturedAt: z.string().trim().max(64).optional(),
      exifReadable: z.boolean().optional(),
      captureSource: z.enum(['camera', 'upload']).optional(),
    })
    .optional(),
  fixLocation: z
    .object({
      coordinates: z.object({ lat: z.number().finite(), lng: z.number().finite() }),
      source: z.enum(REPORT_LOCATION_SOURCES).optional(),
      accuracyMeters: z.number().int().nonnegative().max(100_000).optional(),
    })
    .optional(),
  /** Deprecated free-text note: never stored or returned; still moderated when a legacy client sends it. */
  notes: z.string().trim().max(400).optional(),
  contributorAlias: z.string().trim().max(64).optional(),
  registeredUsername: z.string().trim().max(64).optional(),
  proofId: SafeIdSchema.optional(),
  turnstileToken: z.string().trim().max(4096).optional(),
});

export const PresignUploadsRequestSchema = z.object({
  folder: z.enum(['reports', 'fixes']).default('reports'),
  files: z
    .array(
      z.object({
        contentType: z.literal('image/webp'),
        bytes: z.number().int().positive().max(204_800),
      })
    )
    .min(1)
    .max(1, 'Only 1 photo is allowed per submission.'),
  turnstileToken: z.string().trim().max(4096).optional(),
});

export const CsamProbeRequestSchema = z.object({
  r2Key: R2MediaKeySchema,
  draftDeleteToken: BoundedTokenSchema.min(1, 'Draft token is required.'),
});

export const DeleteDraftRequestSchema = z.object({
  r2Key: R2MediaKeySchema,
  draftDeleteToken: BoundedTokenSchema.min(1, 'Draft token is required.'),
});

export const CsamEmailWebhookSchema = z.object({
  subject: z.string().trim().max(500).optional(),
  sender: z.string().trim().max(320).optional(),
  messageId: z.string().trim().max(320).optional(),
  receivedAt: z.string().trim().max(120).optional(),
  cfRay: z.string().trim().max(120).optional(),
  flaggedUrls: z.array(z.string().trim().max(1000)).max(50).optional(),
  flaggedKeys: z.array(R2MediaKeySchema).max(50).optional(),
  emailBodyText: z.string().max(64_000).optional(),
});

export const VerifyReportRequestSchema = z.object({
  clientId: SafeIdSchema.optional(),
  verified: z.boolean().optional(),
  registeredUsername: z.string().trim().max(64).optional(),
});

export const DeviceSessionPostSchema = z.object({
  deviceId: SafeIdSchema.optional(),
  clientId: SafeIdSchema.optional(),
  turnstileToken: z.string().trim().max(4096).optional(),
});

/** Registers this device's phrase-derived account public key (no readable alias). */
export const AccountRegisterPostSchema = z.object({
  publicKeyJwk: z.unknown(),
});

/** Restore proof: the account public key plus an account-key signature over the request. */
export const AccountRestorePostSchema = z.object({
  publicKeyJwk: z.unknown(),
  timestamp: z.string().trim().max(64).optional(),
  nonce: z.string().trim().max(128).optional(),
  signature: z.string().trim().max(256).optional(),
});

/** Legacy-handle migration bridge: the client handle hash + the new account public key. */
export const LegacyIdentityMigrationPostSchema = z.object({
  legacyAliasHash: z.string().trim().min(8).max(128),
  recoveryPublicKeyJwk: z.unknown(),
});

/**
 * Client attestation of the on-device face/plate blur.
 *
 * The R2 object is uploaded browser→R2 before any server code sees it, so this is a record,
 * not proof: it lets the server (and the `[vision]` ledger) see that a photo arrived with a
 * degraded blur instead of silently assuming every upload was redacted. It is bound into the
 * photo clearance token so the submit-time gate can require it later.
 */
const RedactionAttestationSchema = z.object({
  status: z.enum([
    'applied',
    // The skip reasons come from their single owner, so a reason the client can produce is always
    // accepted here. Hard-coding them is what let `detect_failed` exist client-side only.
    ...REDACTION_SKIP_REASONS,
    // Legacy: pre-forced-setup clients reported a data-saver skip. Still accepted so an older
    // cached client's attestation is not rejected; the current pipeline never sends it.
    'skipped_connection',
  ]),
  faces: z.number().int().min(0).max(64),
  plates: z.number().int().min(0).max(64),
  detector: z.string().trim().max(32),
  // What the client's paint actually applied. Optional and non-strict so a cached pre-treatment
  // client still validates; a diagnostic field must never be able to reject the photo check.
  treatment: z.enum(REDACTION_TREATMENTS).optional(),
});

export const AnalyzePhotoRequestSchema = z
  .object({
    imageDataUrl: z
      .string()
      .trim()
      .max(IMAGE_ANALYSIS_MAX_DATA_URL_CHARS, 'Analysis photo frame exceeds maximum allowed size.')
      .optional(),
    r2Key: R2MediaKeySchema.optional(),
    csamProbeToken: BoundedTokenSchema.optional(),
    draftDeleteToken: BoundedTokenSchema.optional(),
    // A record, never proof: the bytes are uploaded browser→R2 before any server code sees them.
    // Anything this schema cannot represent therefore degrades to "not attested" instead of
    // rejecting the request, because a diagnostic field must never be able to block the photo
    // check — the failure it once caused (a 400 before the vision call) was invisible upstream.
    redaction: RedactionAttestationSchema.optional().catch(undefined),
  })
  .superRefine((data, ctx) => {
    if (!data.imageDataUrl && !data.r2Key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imageDataUrl'],
        message: 'Photo data or R2 media key is required.',
      });
    }
  });

export const AnalyzePhotoSafetySpamStatuses = [
  'valid_civic_issue',
  'spam_ad_or_promo',
  'off_topic_indoor_or_personal',
  'selfie_or_portrait',
  'meme_or_screenshot',
  'blank_or_unusable',
  'unsafe_or_explicit',
] as const;

export type AnalyzePhotoSafetySpamStatus = (typeof AnalyzePhotoSafetySpamStatuses)[number];

// Shared by the zod schema, the Gemini responseSchema, and the OpenRouter JSON Schema so the
// three cannot drift apart.
export const AnalyzePhotoVisualEnvironments = [
  'narrow_alley_eskinita',
  'residential_side_street',
  'major_highway_arterial',
  'transit_station_facility',
  'unknown',
] as const;

export type AnalyzePhotoVisualEnvironment = (typeof AnalyzePhotoVisualEnvironments)[number];

export const AnalyzePhotoResponseSchema = z
  .object({
    category: z.enum(ISSUE_CATEGORIES).optional(),
    description: z.string().trim().max(160).optional(),
    safetyAndSpamStatus: z.enum(AnalyzePhotoSafetySpamStatuses).optional(),
    spamConfidence: z.number().min(0).max(1).optional(),
    rejectionReason: z.string().trim().max(180).optional(),
    visualEnvironment: z.enum(AnalyzePhotoVisualEnvironments).optional(),
    visualContextEvidence: z.string().trim().max(120).optional(),
  })
  .superRefine((data, ctx) => {
    const status = data.safetyAndSpamStatus || 'valid_civic_issue';
    if (status === 'valid_civic_issue') {
      if (!data.category) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['category'],
          message: 'Category is required for valid civic issue.',
        });
      }
      if (!data.description || data.description.length < 4) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['description'],
          message: 'Description must be at least 4 characters.',
        });
      }
    }
  });

export const ReverseGeocodeQuerySchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
});

/**
 * Street search (`/api/geo/search`). `lat`/`lng` are an optional ranking bias taken from the pin
 * already on screen; a request that omits them still gets an answer, just a less local one.
 */
export const AddressSearchQuerySchema = z.object({
  q: z.string().trim().min(ADDRESS_SEARCH_MIN_CHARS).max(80),
  lat: z.coerce.number().finite().min(-90).max(90).optional(),
  lng: z.coerce.number().finite().min(-180).max(180).optional(),
});

export const SuggestAgencyRequestSchema = z.object({
  title: z.string().trim().max(140).optional(),
  description: z.string().trim().max(280).optional(),
  location: z.string().trim().max(180).optional(),
  category: z.string().trim().max(64).optional(),
});

export const SuggestAgencyResponseSchema = z.object({
  primaryAgency: z.string().optional(),
  rationale: z.string().optional(),
  secondaryAgencies: z.array(z.string()).optional(),
  severity: z.enum(['critical', 'high', 'moderate']).optional(),
  actionTip: z.string().optional(),
});
