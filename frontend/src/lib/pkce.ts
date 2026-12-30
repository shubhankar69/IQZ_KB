/**
 * PKCE (Proof Key for Code Exchange, RFC 7636) helpers.
 *
 * The flow:
 *   1. Generate a high-entropy `code_verifier` (random 64 bytes, base64url).
 *   2. Derive `code_challenge = base64url(SHA-256(verifier))`.
 *   3. Send the challenge in the authorization request and the verifier in
 *      the token exchange. Keycloak validates that the two are consistent,
 *      closing the authorization-code-interception gap.
 *
 * No external dependency: Web Crypto's `crypto.getRandomValues` and
 * `crypto.subtle.digest` are baseline in any browser that supports React,
 * and the secure-context requirement is satisfied because Keycloak is
 * reached over HTTPS in any non-dev environment.
 */

const VERIFIER_BYTE_LENGTH = 64; // 64 bytes → 86 base64url chars, in the 43–128 range

function base64UrlEncode(bytes: ArrayBuffer | Uint8Array): string {
  const buffer =
    bytes instanceof Uint8Array
      ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      : bytes;

  const view = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < view.byteLength; i++) {
    binary += String.fromCharCode(view[i]);
  }

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Generate a random `code_verifier` (RFC 7636 §4.1). */
export function generateCodeVerifier(): string {
  const bytes = new Uint8Array(VERIFIER_BYTE_LENGTH);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/**
 * Derive the `code_challenge` from a `code_verifier` using S256 (RFC 7636
 * §4.2). The Keycloak client is configured with
 * `pkce.code.challenge.method = S256`, so the plain method is not accepted
 * and no `plain` variant is exposed.
 */
export async function deriveCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(digest);
}
