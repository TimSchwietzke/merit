/**
 * PLACEHOLDER for development and tests. Its private half was thrown away the
 * moment it was made, so nothing sealed to it can ever be recovered.
 *
 * Run scripts/escrow-keygen.mjs to replace it with the owner's real key. A
 * production build refuses to set any account up while this flag is true
 * (`lib/vault`), so a forgotten step fails safe instead of creating
 * recovery copies nobody can open.
 */
export const ESCROW_PUBLIC_KEY: JsonWebKey = {"kty":"EC","crv":"P-256","x":"KvUrK_leZg0NNbvDO2I7ixzbS1P9xWnO3ChU3Hnw8_U","y":"DAN7keCinZlEhYOpD1kf-JBDhHYG76o4cLLJ_qBZ5hE"}

export const ESCROW_KEY_IS_PLACEHOLDER = true
