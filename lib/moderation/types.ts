export type ModerationField = 'username' | 'description' | 'comment' | 'photo';

export type ModerationErrorCode =
  | 'PROFANITY'
  | 'SLUR_OR_THREAT'
  | 'DOXXING_PHONE'
  | 'IMPERSONATION'
  | 'KEYSMASH_OR_SPAM'
  | 'SHOUTING_CAPS'
  | 'TOO_SHORT'
  | 'BLANK_OR_DUMMY_IMAGE'
  | 'OFF_TOPIC_SELFIE_OR_MEME'
  | 'SPAM_OR_OFF_TOPIC'
  | 'NSFW_OR_EXPLICIT'
  | 'SAFETY_POLICY_VIOLATION'
  | 'VALIDATION_ERROR';

export type GatekeeperResult =
  | { ok: true }
  | {
      ok: false;
      field: ModerationField;
      code: ModerationErrorCode;
      message: string;
      terminal?: boolean;
    };

export interface ModerationFailurePayload {
  ok: false;
  error: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  message?: string;
  terminal?: boolean;
}
