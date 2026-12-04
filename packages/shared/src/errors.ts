/**
 * Error codes (brief section 6.7).
 * `ui` is the short English text shown to staff. `uz` is the Uzbek explanation for the logs.
 * `http` is null for codes that are only logged or raised as alerts.
 */

export type AlertLevel = 'critical' | 'normal';

export interface ErrorDef {
  http: number | null;
  ui: string;
  uz: string;
  kind: 'http' | 'alert' | 'log' | 'client';
}

export const ERRORS = {
  'AUTH-001': {
    http: 401,
    kind: 'http',
    ui: 'Invalid username or password.',
    uz: "Kirish rad etildi: login yoki parol noto'g'ri (qaysi biri ekani foydalanuvchiga aytilmaydi).",
  },
  'AUTH-002': {
    http: 429,
    kind: 'http',
    ui: 'Too many attempts. Try again in 15 minutes.',
    uz: "Juda ko'p muvaffaqiyatsiz urinish (15 daqiqada 5 ta): IP yoki login vaqtincha bloklandi.",
  },
  'AUTH-003': {
    http: 401,
    kind: 'http',
    ui: 'Your session has expired. Please sign in again.',
    uz: 'Sessiya topilmadi yoki muddati tugagan (12 soat harakatsizlik yoki 7 kun), qayta kirish kerak.',
  },
  'AUTH-004': {
    http: 403,
    kind: 'http',
    ui: 'This account is disabled.',
    uz: "Foydalanuvchi o'chirilgan (active=false), kirish rad etildi.",
  },
  'AUTH-005': {
    http: 403,
    kind: 'http',
    ui: 'Please set a new password.',
    uz: 'Foydalanuvchi avval parolini almashtirishi shart (must_change_password=true).',
  },
  'PERM-001': {
    http: 403,
    kind: 'http',
    ui: "You can't change this field.",
    uz: "Foydalanuvchining roli bu maydonni o'zgartirishga ruxsat bermaydi.",
  },
  'PERM-002': {
    http: 403,
    kind: 'http',
    ui: "You can't change this truck.",
    uz: "Bu mashina foydalanuvchining dispetcher guruhiga tegishli emas (yoki UPCOMING), o'zgartirish rad etildi.",
  },
  'PERM-003': {
    http: 403,
    kind: 'http',
    ui: "You don't have access.",
    uz: "Ruxsat yo'q: bu amal faqat admin yoki ceo uchun.",
  },
  'PERM-004': {
    http: 403,
    kind: 'http',
    ui: 'Your account is view-only. Ask your admin.',
    uz: "Foydalanuvchi cheklangan (read_only=true): faqat ko'rishi mumkin, o'zgartirish rad etildi.",
  },
  'PERM-005': {
    http: 403,
    kind: 'http',
    ui: 'This week is closed. Ask your admin to change it.',
    uz: "O'tgan hafta yopilgan va arxivlangan: dispetcher faqat joriy haftani o'zgartira oladi.",
  },
  'MODE-001': {
    http: 423,
    kind: 'http',
    ui: 'Board is read-only: the team is working in the Google Sheet.',
    uz: "SHEET rejimi yoqilgan: board faqat o'qish uchun, o'zgartirish rad etildi.",
  },
  'VAL-001': {
    http: 422,
    kind: 'http',
    ui: 'Invalid status.',
    uz: "Status kodi noto'g'ri yoki Statuses ro'yxatida yo'q.",
  },
  'VAL-002': {
    http: 422,
    kind: 'http',
    ui: 'Text is too long (max N characters).',
    uz: 'Matn ruxsat etilgan uzunlikdan oshib ketdi.',
  },
  'VAL-003': {
    http: 422,
    kind: 'http',
    ui: 'Enter a valid amount.',
    uz: "Summa noto'g'ri formatda (raqam, ko'pi bilan 2 kasr, yoki bo'sh).",
  },
  'VAL-004': {
    http: 404,
    kind: 'http',
    ui: 'Truck not found.',
    uz: 'Mashina (truck_id) topilmadi yoki arxivlangan.',
  },
  'VAL-005': {
    http: 422,
    kind: 'http',
    ui: 'Enter a trailer ID for this load.',
    uz: 'Yuk uchun treyler ID kiriting.',
  },
  'VAL-006': {
    http: 422,
    kind: 'http',
    ui: 'Enter deadhead miles before loaded miles. Enter 0 if there were none.',
    uz: 'Loaded miles oldidan deadhead miles kiriting. Bo‘lmasa, 0 kiriting.',
  },
  'VAL-007': {
    http: 422,
    kind: 'http',
    ui: 'Enter a valid date. Delivery must be on or after pickup.',
    uz: 'To‘g‘ri sana kiriting. Yetkazish sanasi yuk olish sanasidan oldin bo‘lmasin.',
  },
  'VAL-008': {
    http: 422,
    kind: 'http',
    ui: 'Enter miles as a whole number from 0 to 999999.',
    uz: 'Milni 0 dan 999999 gacha butun son bilan kiriting.',
  },
  'VER-001': {
    http: 409,
    kind: 'http',
    ui: 'Someone just changed this truck. Latest data loaded.',
    uz: "Versiya to'qnashuvi: bu mashinani boshqa foydalanuvchi hozirgina o'zgartirgan, yangi qator qaytarildi.",
  },
  'SYNC-001': {
    http: null,
    kind: 'alert',
    ui: 'Sync with Google Sheets is delayed.',
    uz: "Google Sheets bilan sinxronlash kechikmoqda: outboxda 60 soniyadan eski yozilmagan o'zgarishlar bor.",
  },
  'SYNC-002': {
    http: null,
    kind: 'alert',
    ui: 'Google Sheets is unavailable. Changes are saved and will sync.',
    uz: "Google Sheets ishlamayapti: DEGRADED rejim, o'zgarishlar SQLite outboxda saqlanmoqda va keyin yoziladi.",
  },
  'SYNC-003': {
    http: null,
    kind: 'log',
    ui: 'Sheets quota (429): waiting and retrying.',
    uz: 'Sheets kvotasi tugadi yoki server xatosi: kutib, qayta urinilmoqda.',
  },
  'SYNC-004': {
    http: null,
    kind: 'alert',
    ui: 'A change could not be saved to the Sheet. Admin notified.',
    uz: "Bitta o'zgarishni Sheetga yozib bo'lmadi (400), u karantinga olindi; qolganlari yozildi.",
  },
  'SYNC-005': {
    http: null,
    kind: 'log',
    ui: 'Manual edit found in Today and accepted (source=SHEET).',
    uz: "Today varag'ida qo'lda o'zgartirish topildi va qabul qilindi (source=SHEET).",
  },
  'SYNC-006': {
    http: null,
    kind: 'log',
    ui: 'Sheet and pending board change collided; Sheet value won.',
    uz: "Sheetdagi qo'lda o'zgartirish va hali yozilmagan board o'zgarishi to'qnashdi: Sheet qiymati qoldi, board o'zgarishi bekor qilindi.",
  },
  'SYNC-007': {
    http: null,
    kind: 'alert',
    ui: 'A row in the Sheet is invalid and was ignored.',
    uz: "Sheetdagi qator noto'g'ri (bo'sh kalit, takror truck_id, noma'lum mashina yoki status) va e'tiborsiz qoldirildi.",
  },
  'SYNC-008': {
    http: null,
    kind: 'log',
    ui: 'Row position drift detected and corrected.',
    uz: "Today varag'ida qator joyi siljigan (A ustuni tekshirildi), xarita tuzatildi.",
  },
  'SYS-001': {
    http: 500,
    kind: 'http',
    ui: 'Something went wrong. Reference: REQUEST_ID.',
    uz: 'Kutilmagan server xatosi.',
  },
  'SYS-002': {
    http: 503,
    kind: 'http',
    ui: 'Board is temporarily unavailable.',
    uz: 'SQLite yoki disk xatosi: board vaqtincha ishlamayapti.',
  },
  'SYS-003': {
    http: null,
    kind: 'alert',
    ui: "Yesterday's snapshot was taken late.",
    uz: "Kechagi snapshot kech olindi: kun almashganda (00:00 Central) server o'chiq bo'lgan.",
  },
  'SYS-004': {
    http: null,
    kind: 'log',
    ui: 'A setting could not be read; default used.',
    uz: "Settings varag'idagi sozlamani o'qib bo'lmadi, standart qiymat ishlatildi.",
  },
  'WARN-001': {
    http: 200,
    kind: 'http',
    ui: 'ETA saved as text.',
    uz: 'ETA vaqtga aylantirilmadi, faqat matn (eta_raw) sifatida saqlandi. Bu xato emas.',
  },
  'WARN-002': {
    http: null,
    kind: 'client',
    ui: "You're offline. Editing is paused.",
    uz: "Brauzer oflayn: tahrirlash to'xtatildi.",
  },
} as const satisfies Record<string, ErrorDef>;

export type ErrorCode = keyof typeof ERRORS;

export const CRITICAL_ALERTS: readonly ErrorCode[] = ['SYNC-002', 'SYNC-004', 'SYS-002'];

export function uiText(code: ErrorCode, params?: { max?: number; requestId?: string }): string {
  let t: string = ERRORS[code].ui;
  if (params?.max !== undefined) t = t.replace('N', String(params.max));
  if (params?.requestId !== undefined) t = t.replace('REQUEST_ID', params.requestId);
  return t;
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    request_id: string;
    /** VER-001: the current row. */
    current?: unknown;
    /** VAL-002: which field. */
    field?: string;
  };
}
