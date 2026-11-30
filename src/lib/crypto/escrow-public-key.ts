/**
 * The operator recovery key, public half (docs/specs/encryption.md, AC13).
 * Written by scripts/escrow-keygen.mjs on 2026-11-30. The private half is
 * offline with the owner. Replacing this key makes every existing recovery
 * copy unopenable by the new private key, so it is not replaced lightly.
 */
export const ESCROW_PUBLIC_KEY: JsonWebKey = {"kty":"EC","crv":"P-256","x":"6yEHyUDXEM5HwzECWiVxNqtmwaWiShcYOP0_8RSUl9g","y":"DgFmIaGUsIUAAqI0XhXqJdLyYWlbRKn6O4QnH2EvDPE"}

/** False: this is the owner's real key, and production may set accounts up with it. */
export const ESCROW_KEY_IS_PLACEHOLDER = false
