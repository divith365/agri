#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

const cryptoImpl = webcrypto;

const DEMO_USERS = [
  {
    name: 'Dr. Kavitha Deshpande',
    mobile: '9845000101',
    role: 'valuator',
    locked: 0,
    failedAttempts: 0,
    mustChangePin: 0,
    active: 1,
    note: 'Active valuator (ready to test /valuator)'
  },
  {
    name: 'Dr. Ramesh Patil',
    mobile: '9845000102',
    role: 'valuator',
    locked: 0,
    failedAttempts: 0,
    mustChangePin: 1,
    active: 1,
    note: 'Valuator with forced first-login PIN change'
  },
  {
    name: 'Dr. Vikram Shetty',
    mobile: '9845000103',
    role: 'valuator',
    locked: 1,
    failedAttempts: 5,
    mustChangePin: 0,
    active: 1,
    note: 'Locked valuator (test Unlock button as Moderator)'
  },
  {
    name: 'Prof. Basavaraj Angadi',
    mobile: '9845000201',
    role: 'reviewer',
    locked: 0,
    failedAttempts: 0,
    mustChangePin: 0,
    active: 1,
    note: 'Active reviewer (ready to test /reviewer)'
  },
  {
    name: 'Prof. Meenakshi Joshi',
    mobile: '9845000202',
    role: 'reviewer',
    locked: 0,
    failedAttempts: 0,
    mustChangePin: 1,
    active: 1,
    note: 'Reviewer pending initial PIN change'
  },
  {
    name: 'Arjun Naik',
    mobile: '9845000301',
    role: 'scan_team',
    locked: 0,
    failedAttempts: 0,
    mustChangePin: 0,
    active: 1,
    note: 'Active scan team member (ready to test /scan)'
  },
  {
    name: 'Ravi Kumar',
    mobile: '9845000302',
    role: 'scan_team',
    locked: 0,
    failedAttempts: 0,
    mustChangePin: 0,
    active: 0,
    note: 'Inactive scan team member (test status filter & activation)'
  }
];

function parseArgs(argv) {
  const args = { env: 'local', pinSecret: '', clean: false, pinsJson: '' };
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    const val = argv[i + 1];
    if (key === '--env' && val) {
      args.env = val;
      i++;
    } else if (key === '--pin-secret' && val) {
      args.pinSecret = val;
      i++;
    } else if (key === '--pins-json' && val) {
      args.pinsJson = val;
      i++;
    } else if (key === '--clean') {
      args.clean = true;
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

function runWranglerSql(env, sql) {
  const wranglerArgs = ['wrangler', 'd1', 'execute', 'DB', '--yes', '--command', sql];
  if (env === 'local') {
    wranglerArgs.push('--local');
  } else if (env === 'preview' || env === 'production') {
    wranglerArgs.push('--remote', '--env', env);
  } else {
    throw new Error(`Invalid --env: ${env}. Use local, preview, or production.`);
  }
  execFileSync('npx', wranglerArgs, {
    cwd: path.resolve(import.meta.dirname, '..'),
    stdio: 'inherit'
  });
}

async function main() {
  const args = parseArgs(process.argv);

  if (args.clean) {
    const mobiles = DEMO_USERS.map((u) => `'${u.mobile}'`).join(', ');
    const cleanSql = `DELETE FROM users WHERE mobile IN (${mobiles});`;
    runWranglerSql(args.env, cleanSql);
    console.log(`Removed demo users from ${args.env}.`);
    return;
  }

  const pinSecret = args.pinSecret || process.env.PIN_SECRET || readLocalDevVar('PIN_SECRET');
  if (!pinSecret) {
    console.error('PIN_SECRET is required via --pin-secret, PIN_SECRET env var, or .dev.vars');
    process.exit(1);
  }

  const presetPins = args.pinsJson ? JSON.parse(args.pinsJson) : {};
  const statements = [];
  const seeded = [];

  for (const user of DEMO_USERS) {
    const pin = presetPins[user.mobile] || generateRandomPin();
    const pinHash = await hashPin(pin, pinSecret);
    const id = cryptoImpl.randomUUID();
    statements.push(`
INSERT INTO users (id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active)
VALUES ('${id}', '${sqlEscape(user.name)}', '${user.mobile}', '${user.role}', '${sqlEscape(pinHash)}', ${user.failedAttempts}, ${user.locked}, ${user.mustChangePin}, ${user.active})
ON CONFLICT(mobile) DO UPDATE SET
  name = excluded.name,
  role = excluded.role,
  pin_hash = excluded.pin_hash,
  failed_attempts = excluded.failed_attempts,
  locked = excluded.locked,
  must_change_pin = excluded.must_change_pin,
  active = excluded.active,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');`.trim());
    seeded.push({ ...user, pin });
  }

  runWranglerSql(args.env, statements.join('\n'));

  console.log(`\nDemo users seeded (${args.env}):`);
  for (const item of seeded) {
    console.log(
      `  ${item.role.padEnd(10)} | ${item.mobile} | PIN: ${item.pin} | ${item.name} (${item.note})`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
