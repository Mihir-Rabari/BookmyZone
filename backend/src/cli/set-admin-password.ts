// Operator CLI: set a permanent password for an existing admin account when no other admin can issue a reset.
//   docker exec -it bmz-backend-1 node dist/cli/set-admin-password.js admin@example.com
// The password is typed at a hidden prompt (twice), is never an argument, is never logged and is stored only as a hash.
// It clears the forced password change and revokes the account's sessions.
import { hashPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { loadConfig } from '../config/validation';
import { DatabaseCredentials } from '../db/db-credentials';
import * as schema from '../db/schema';

const MIN_LENGTH = 12;

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error('run with -it so the password can be typed at a hidden prompt'));
    process.stdout.write(question);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (ch: string): void => {
      for (const c of ch) {
        if (c === '\u0003') { stdin.setRawMode(false); process.stdout.write('\n'); return reject(new Error('cancelled')); }
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n');
          return resolve(value);
        }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on('data', onData);
  });
}

async function main(): Promise<number> {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  if (!email.includes('@')) { console.error('usage: set-admin-password.js <admin email>'); return 2; }
  const config = loadConfig();
  const pool = new Pool({ ...new DatabaseCredentials(config.databaseUrl, config.dbSecretArn, config.awsRegion).poolConfig(), max: 2 });
  const db = drizzle(pool, { schema });
  try {
    const [user] = await db.select({ id: schema.authUser.id, email: schema.authUser.email }).from(schema.authUser).where(eq(schema.authUser.email, email)).limit(1);
    if (!user) { console.error('No account with that email.'); return 1; }
    const [grant] = await db.select({ id: schema.adminAccess.id }).from(schema.adminAccess).where(and(eq(schema.adminAccess.userId, user.id), eq(schema.adminAccess.active, true))).limit(1);
    if (!grant) { console.error('That account is not an active admin.'); return 1; }
    const first = await promptHidden(`New password for ${user.email} (min ${MIN_LENGTH} characters): `);
    if (first.length < MIN_LENGTH) { console.error(`Too short: use at least ${MIN_LENGTH} characters.`); return 1; }
    const second = await promptHidden('Repeat the password: ');
    if (first !== second) { console.error('The two entries differ. Nothing was changed.'); return 1; }
    const hash = await hashPassword(first);
    await db.transaction(async (tx) => {
      const changed = await tx.update(schema.authAccount).set({ password: hash, updatedAt: new Date() })
        .where(and(eq(schema.authAccount.userId, user.id), eq(schema.authAccount.providerId, 'credential'))).returning({ id: schema.authAccount.id });
      if (changed.length === 0) throw new Error('This account has no password credential.');
      await tx.update(schema.authUser).set({ mustChangePassword: false, tempPasswordExpiresAt: null, updatedAt: new Date() }).where(eq(schema.authUser.id, user.id));
      await tx.delete(schema.authSession).where(eq(schema.authSession.userId, user.id));
    });
    console.log(`Password set for ${user.email}. Sign in with it and your two-factor code.`);
    return 0;
  } finally {
    await pool.end();
  }
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`failed: ${e.message}`); process.exit(1); });
