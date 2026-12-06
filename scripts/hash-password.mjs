// Erzeugt den Passwort-Hash für das Secret OPERATOR_PASSWORD_HASH.
// Aufruf: node scripts/hash-password.mjs   (Passwort wird abgefragt, nicht in der Shell-Historie gespeichert)
import { createInterface } from 'node:readline';

const ITER = 100000;
const rl = createInterface({ input: process.stdin, output: process.stdout });
rl.stdoutMuted = true;
rl._writeToOutput = (s) => { if (!rl.stdoutMuted || s.startsWith('Passwort')) process.stdout.write(s); };
rl.question('Passwort (mindestens 12 Zeichen): ', async (pw) => {
  rl.close();
  process.stdout.write('\n');
  if (pw.length < 12) { console.error('Zu kurz.'); process.exit(1); }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  const b64 = (a) => Buffer.from(a).toString('base64');
  console.log(`pbkdf2$${ITER}$${b64(salt)}$${b64(new Uint8Array(bits))}`);
  console.log('\nSetzen mit: npx wrangler secret put OPERATOR_PASSWORD_HASH');
});
