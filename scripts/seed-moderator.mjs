#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

const cryptoImpl = webcrypto;

function parseArgs(argv) {
  const args = {
    env: 'local',
    mobile: '',
    name: 'Chief Moderator',
    pin: '',
    pinSecret: ''
  };
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    const val = argv[i + 1];
    if (key === '--env' && val) {
      args.env = val;
      i++;
    } else if (key === '--mobile' && val) {
      args.mobile = val.trim();
      i++;
    } else if (key === '--name' && val) {
      args.name = val.trim();
      i++;
    } else if (key === '--pin' && val) {
      args.pin = val.trim();
      i++;
    } else if (key === '--pin-secret' && val) {
      args.pinSecret = val;
      i++;
    }
  }
  return args;
}

function readLocalDevVar(name) {
  const devVarsPath = path.resolve(import.meta.dirname, '..', '.dev.vars');
  if (!fs.existsSync(devVarsPath)) return '';
  const content = fs.readFileSync(devVarsPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k === name) return v;
  }
  return '';
}

function generateRandomPin() {
  const limit = 4_294_000_000;
  const buf = new Uint32Array(1);
  while (true) {
    cryptoImpl.getRandomValues(buf);
    if (buf[0] < limit) {
      return String(buf[0] % 1_000_000).padStart(6, '0');
    }
  }
}

async function hashPin(pin, pinSecret) {
  const salt = new Uint8Array(16);
  cryptoImpl.getRandomValues(salt);
  const encoder = new TextEncoder();
  const secretBytes = encoder.encode(`:${pinSecret}`);
  const combined = new Uint8Array(salt.length + secretBytes.length);
  combined.set(salt, 0);
  combined.set(secretBytes, salt.length);
  const effectiveSalt = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', combined));

  const keyMaterial = await cryptoImpl.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await cryptoImpl.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: effectiveSalt, iterations: 100_000 },
    keyMaterial,
    256
  );

  const toB64 = (bytes) => Buffer.from(bytes).toString('base64');
  return `pbkdf2_sha256$100000$${toB64(salt)}$${toB64(new Uint8Array(derivedBits))}`;
}

function sqlEscape(str) {
  return str.replace(/'/g, "''");
}

async function main() {
  const args = parseArgs(process.argv);
  if (!/^\d{10}$/.test(args.mobile)) {
    console.error('Usage: node scripts/seed-moderator.mjs --mobile <10-digit-mobile> [--name "Name"] [--pin <6-digit>] [--env local|preview|production] [--pin-secret <secret>]');
    process.exit(1);
  }

  const pinSecret = args.pinSecret || process.env.PIN_SECRET || readLocalDevVar('PIN_SECRET');
  if (!pinSecret) {
    console.error('PIN_SECRET is required via --pin-secret, PIN_SECRET env var, or .dev.vars');
    process.exit(1);
  }

  const pin = args.pin || generateRandomPin();
  if (!/^\d{6}$/.test(pin)) {
    console.error('PIN must be exactly 6 digits');
    process.exit(1);
  }

  const pinHash = await hashPin(pin, pinSecret);
  const id = cryptoImpl.randomUUID();

  const sql = `
INSERT INTO users (id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active)
VALUES ('${sqlEscape(id)}', '${sqlEscape(args.name)}', '${sqlEscape(args.mobile)}', 'moderator', '${sqlEscape(pinHash)}', 0, 0, 1, 1)
ON CONFLICT(mobile) DO UPDATE SET
  name = excluded.name,
  role = 'moderator',
  pin_hash = excluded.pin_hash,
  failed_attempts = 0,
  locked = 0,
  must_change_pin = 1,
  active = 1,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE mobile = '${sqlEscape(args.mobile)}');
`.trim();

  const wranglerArgs = ['wrangler', 'd1', 'execute', 'DB', '--yes', '--command', sql];
  if (args.env === 'local') {
    wranglerArgs.push('--local');
  } else if (args.env === 'preview' || args.env === 'production') {
    wranglerArgs.push('--remote', '--env', args.env);
  } else {
    console.error(`Invalid --env: ${args.env}. Use local, preview, or production.`);
    process.exit(1);
  }

  execFileSync('npx', wranglerArgs, {
    cwd: path.resolve(import.meta.dirname, '..'),
    stdio: 'inherit'
  });

  console.log('\nModerator account seeded/reset successfully:');
  console.log(`  Environment : ${args.env}`);
  console.log(`  Name        : ${args.name}`);
  console.log(`  Mobile      : ${args.mobile}`);
  console.log(`  Initial PIN : ${pin} (must be changed on first login)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
