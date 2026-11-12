/**
 * Shared helpers for the CLI tools: config, Google client, prompts.
 * Tools never print secrets. Passwords are only read from the terminal (never from arguments).
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { createRealClient, type SheetsClient } from '../apps/server/src/sheets/client.js';

const toolEnv = z.object({
  GOOGLE_SA_KEY_FILE: z.string().min(1),
  SHEET_BOARD_ID: z.string().min(10),
  SHEET_USERS_ID: z.string().min(10),
  SHEET_LOGS_ID: z.string().min(10),
  SHEET_GROSS_ARCHIVE_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length >= 10 ? v.trim() : undefined)),
  ADMIN_EMAIL: z.email(),
});
export type ToolEnv = z.infer<typeof toolEnv>;

export function loadToolEnv(env: NodeJS.ProcessEnv = process.env): ToolEnv {
  const r = toolEnv.safeParse(env);
  if (!r.success) {
    const names = [...new Set(r.error.issues.map((i) => i.path.join('.')))].join(', ');
    console.error(
      `Missing or invalid environment variables: ${names}. Load /etc/jm-board/env first.`,
    );
    console.error(`Muhit o'zgaruvchilari yo'q yoki noto'g'ri: ${names}.`);
    process.exit(2);
  }
  return r.data;
}

export async function realClient(
  env: ToolEnv,
): Promise<{ client: SheetsClient; serviceEmail: string }> {
  const key = JSON.parse(readFileSync(env.GOOGLE_SA_KEY_FILE, 'utf8')) as { client_email?: string };
  return {
    client: await createRealClient(env.GOOGLE_SA_KEY_FILE),
    serviceEmail: key.client_email ?? '',
  };
}

export function hasFlag(argv: string[], flag: string): boolean {
  return argv.includes(flag);
}

export function flagValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`${flag}=`));
  return eq?.slice(flag.length + 1);
}

export async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((resolve) => rl.question(question, resolve));
  } finally {
    rl.close();
  }
}

const CTRL_C = String.fromCharCode(3);
const DEL = String.fromCharCode(127);
const BACKSPACE = String.fromCharCode(8);

/** Read a line from the terminal without echoing it. */
export async function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) throw new Error('A terminal is required to type the password.');
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          done();
          resolve(value);
          return;
        }
        if (c === CTRL_C) {
          done();
          reject(new Error('Cancelled'));
          return;
        }
        if (c === DEL || c === BACKSPACE) value = value.slice(0, -1);
        else value += c;
      }
    };
    const done = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
    };
    stdin.on('data', onData);
  });
}

export function run(main: () => Promise<void>): void {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
