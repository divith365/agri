const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_BYTES = 32;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function computeEffectiveSalt(salt: Uint8Array, pinSecret: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const secretBytes = encoder.encode(`:${pinSecret}`);
  const combined = new Uint8Array(salt.length + secretBytes.length);
  combined.set(salt, 0);
  combined.set(secretBytes, salt.length);
  const digest = await crypto.subtle.digest('SHA-256', combined);
  return new Uint8Array(digest);
}

async function derivePinBits(pin: string, salt: Uint8Array, pinSecret: string, iterations: number): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const effectiveSalt = await computeEffectiveSalt(salt, pinSecret);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: effectiveSalt as BufferSource,
      iterations
    },
    keyMaterial,
    DERIVED_BYTES * 8
  );
  return new Uint8Array(bits);
}

export async function hashPin(pin: string, pinSecret: string): Promise<string> {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePinBits(pin, salt, pinSecret, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(derived)}`;
}

export async function verifyPin(pin: string, storedHash: string, pinSecret: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const [algo, iterStr, saltB64, hashB64] = parts;
  if (algo !== 'pbkdf2_sha256') return false;
  const iterations = Number(iterStr);
  if (!Number.isInteger(iterations) || iterations < 10_000) return false;
  try {
    const salt = fromBase64(saltB64!);
    const expected = fromBase64(hashB64!);
    const derived = await derivePinBits(pin, salt, pinSecret, iterations);
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateRandomPin(): string {
  // Rejection sampling in [0, 1_000_000) to avoid modulo bias
  const limit = 4_294_000_000;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0]!;
    if (val < limit) {
      return String(val % 1_000_000).padStart(6, '0');
    }
  }
}

export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashSessionToken(token: string): Promise<string> {
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(token));
  return toHex(new Uint8Array(digest));
}
