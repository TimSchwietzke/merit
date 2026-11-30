#!/usr/bin/env node
// Makes the operator recovery key, once (docs/specs/encryption.md, AC13).
//
//   node scripts/escrow-keygen.mjs "$HOME/projects/merit-backups/merit-recovery-key.json"
//
// Writes the PRIVATE key to the path given, readable only by you, and the
// PUBLIC key into src/lib/crypto/escrow-public-key.ts, which is committed.
// Prints nothing secret.
//
// Then, before merging: put the private key into your password manager, write
// its `d` value on paper, and keep the paper somewhere safe. Whoever has `d`
// can recover any account, and without it nobody can, including you.

import { writeFileSync, existsSync, chmodSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = process.argv[2]
if (!out) {
  console.error('usage: node scripts/escrow-keygen.mjs <path for the private key, outside the repo>')
  process.exit(1)
}
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = resolve(out)
if (target.startsWith(repo + '/')) {
  console.error('refusing: the private key must not be written inside the repository')
  process.exit(1)
}
if (existsSync(target)) {
  console.error(`refusing: ${target} exists; a new key would make the old recovery copies useless`)
  process.exit(1)
}

const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
const priv = await crypto.subtle.exportKey('jwk', pair.privateKey)
const pub = await crypto.subtle.exportKey('jwk', pair.publicKey)
const created = new Date().toISOString().slice(0, 10)

writeFileSync(
  target,
  JSON.stringify({ note: 'merit operator recovery key. Keep offline. d is the secret part.', created, jwk: priv }, null, 2) + '\n',
  { mode: 0o600 },
)
chmodSync(target, 0o600)

const publicModule = `/**
 * The operator recovery key, public half (docs/specs/encryption.md, AC13).
 * Written by scripts/escrow-keygen.mjs on ${created}. The private half is
 * offline with the owner. Replacing this key makes every existing recovery
 * copy unopenable by the new private key, so it is not replaced lightly.
 */
export const ESCROW_PUBLIC_KEY: JsonWebKey = ${JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y })}

/** False: this is the owner's real key, and production may set accounts up with it. */
export const ESCROW_KEY_IS_PLACEHOLDER = false
`
writeFileSync(resolve(repo, 'src/lib/crypto/escrow-public-key.ts'), publicModule)

console.log(`private key written to ${target} (mode 600)`)
console.log('public key written to src/lib/crypto/escrow-public-key.ts')
console.log('next: password manager, d on paper, then commit the public key file')
