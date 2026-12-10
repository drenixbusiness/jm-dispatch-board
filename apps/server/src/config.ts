import { existsSync, statSync } from 'node:fs';
import { z } from 'zod';
import { DATATRUCK_COMPANY_RE, isDatatruckLoadPath } from './core/datatruck.js';

/**
 * Configuration from environment variables (brief section 3).
 * Fails fast with a clear message (English + Uzbek) if anything is missing.
 * Secrets are never printed: describeConfig() only says "set" / "missing".
 */

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['production', 'development', 'test']).default('production'),
  APP_ORIGIN: z.url(),
  DATA_DIR: z.string().min(1),
  GOOGLE_SA_KEY_FILE: z.string().min(1),
  SHEET_BOARD_ID: z.string().min(10),
  SHEET_USERS_ID: z.string().min(10),
  SHEET_LOGS_ID: z.string().min(10),
  /** The dispatch team's spreadsheet with all past Gross weeks (read into Gross history). */
  SHEET_GROSS_ARCHIVE_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length >= 10 ? v.trim() : undefined)),
  /** "1": also write a tab per finished week into that spreadsheet. Off until the owner says so. */
  GROSS_ARCHIVE_WRITE: z
    .string()
    .optional()
    .transform((v) => v === '1' || v?.trim().toLowerCase() === 'true'),
  /** The Save board spreadsheet: a tab per dispatcher group. Not set: rows stay in the app only. */
  SHEET_SAVE_BOARD_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length >= 10 ? v.trim() : undefined)),
  DATATRUCK_COMPANY: z
    .string()
    .trim()
    .refine((v) => !v || DATATRUCK_COMPANY_RE.test(v))
    .optional(),
  DATATRUCK_API_TOKEN: z.string().trim().optional(),
  DATATRUCK_LOAD_PATH: z
    .string()
    .trim()
    .refine((v) => !v || isDatatruckLoadPath(v))
    .optional(),
  ADMIN_EMAIL: z.email(),
  SESSION_COOKIE_NAME: z
    .string()
    .regex(/^[a-zA-Z0-9_]+$/)
    .default('jm_session'),
});

export type Config = z.infer<typeof envSchema>;

/**
 * The dispatch team's original Gross archive ("Gross archive Joshua Meuzelaar LLC"). The board
 * may read it but never writes to it (owner's rule): weekly tabs go to a copy.
 */
export const TEAM_ARCHIVE_ORIGINAL = '1fizu7k-1foMND6PNcul0bykhGjMAu5LhI3BNZte3Xvk';

/** Weekly tabs are written: GROSS_ARCHIVE_WRITE is on and the archive is not the team's original. */
export function archiveWriteOn(
  cfg: Pick<Config, 'GROSS_ARCHIVE_WRITE' | 'SHEET_GROSS_ARCHIVE_ID'>,
): boolean {
  return (
    cfg.GROSS_ARCHIVE_WRITE &&
    !!cfg.SHEET_GROSS_ARCHIVE_ID &&
    cfg.SHEET_GROSS_ARCHIVE_ID !== TEAM_ARCHIVE_ORIGINAL
  );
}

export class ConfigError extends Error {}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  opts: { checkKeyFile?: boolean } = {},
): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.') || '(root)');
    throw new ConfigError(
      `Configuration error: missing or invalid environment variables: ${[...new Set(fields)].join(', ')}. ` +
        `See .env.example. | Sozlama xatosi: quyidagi muhit o'zgaruvchilari yo'q yoki noto'g'ri: ${[...new Set(fields)].join(', ')}.`,
    );
  }
  const cfg = parsed.data;
  if (opts.checkKeyFile !== false) {
    if (!existsSync(cfg.GOOGLE_SA_KEY_FILE)) {
      throw new ConfigError(
        `Service account key file not found at GOOGLE_SA_KEY_FILE. | Service account kalit fayli topilmadi (GOOGLE_SA_KEY_FILE).`,
      );
    }
    if (process.platform !== 'win32') {
      const mode = statSync(cfg.GOOGLE_SA_KEY_FILE).mode & 0o077;
      if (mode !== 0) {
        throw new ConfigError(
          `Service account key file must be chmod 600 (no group/other access). | Kalit fayli huquqlari 600 bo'lishi kerak.`,
        );
      }
    }
  }
  return cfg;
}

/** Safe summary for the startup log: no secrets, no IDs in full. */
export function describeConfig(cfg: Config): Record<string, string | number> {
  const mask = (v: string) => (v ? `set (…${v.slice(-4)})` : 'missing');
  return {
    PORT: cfg.PORT,
    NODE_ENV: cfg.NODE_ENV,
    APP_ORIGIN: cfg.APP_ORIGIN,
    DATA_DIR: cfg.DATA_DIR,
    GOOGLE_SA_KEY_FILE: existsSync(cfg.GOOGLE_SA_KEY_FILE) ? 'present' : 'missing',
    SHEET_BOARD_ID: mask(cfg.SHEET_BOARD_ID),
    SHEET_USERS_ID: mask(cfg.SHEET_USERS_ID),
    SHEET_LOGS_ID: mask(cfg.SHEET_LOGS_ID),
    SHEET_GROSS_ARCHIVE_ID: cfg.SHEET_GROSS_ARCHIVE_ID
      ? mask(cfg.SHEET_GROSS_ARCHIVE_ID)
      : 'not set (Gross archive not read)',
    GROSS_ARCHIVE_WRITE: archiveWriteOn(cfg)
      ? 'on (a tab per finished week)'
      : cfg.GROSS_ARCHIVE_WRITE
        ? "refused: SHEET_GROSS_ARCHIVE_ID is the team's original archive (read only)"
        : 'off',
    SHEET_SAVE_BOARD_ID: cfg.SHEET_SAVE_BOARD_ID
      ? mask(cfg.SHEET_SAVE_BOARD_ID)
      : 'not set (Save board kept in the app only)',
    DATATRUCK: cfg.DATATRUCK_COMPANY && cfg.DATATRUCK_API_TOKEN ? 'enabled' : 'off',
    ADMIN_EMAIL: cfg.ADMIN_EMAIL ? 'set' : 'missing',
    SESSION_COOKIE_NAME: cfg.SESSION_COOKIE_NAME,
  };
}
