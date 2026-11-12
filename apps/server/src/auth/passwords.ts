/**
 * argon2id with the brief's parameters: memory 19456 KiB, time 2, parallelism 1.
 * At most 2 hashes run at the same time (RAM budget); the rest wait in line.
 */
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

const OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
const MAX_CONCURRENT = 2;

let running = 0;
const waiting: (() => void)[] = [];

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export function hashPassword(password: string): Promise<string> {
  return limited(() => argon2.hash(password, OPTS));
}

/** A real hash of a random password: used to spend the same time when the user does not exist. */
let dummy: Promise<string> | null = null;

export async function verifyPassword(hash: string | null, password: string): Promise<boolean> {
  if (!hash) {
    dummy ??= hashPassword(randomBytes(16).toString('hex'));
    const d = await dummy;
    await limited(() => argon2.verify(d, password).catch(() => false));
    return false;
  }
  if (!hash.startsWith('$argon2id$')) return false;
  return limited(() => argon2.verify(hash, password).catch(() => false));
}

/** Temporary password shown once to the admin: 14 chars, no look-alike characters. */
export function tempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(14);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}
