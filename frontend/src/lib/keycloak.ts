import keycloakConfig, { authorizeEndpoint } from './keycloak-config';

/**
 * The one request the browser still makes to Keycloak.
 *
 * The authorization-code flow starts here and ends at the API: the SPA
 * sends the browser to the authorization endpoint, and it hands the code
 * and the PKCE verifier to `/api/auth/session`, which exchanges them and
 * keeps the refresh token in an HttpOnly cookie (IQZ-012).
 *
 * The token endpoint is not used by the browser at all. A refresh token
 * that the browser can see is a refresh token that can be stolen, and
 * the exchange needs nothing the browser has to know.
 */
export function authorizeUrl(state: string, codeChallenge: string): string {
  const params = new URLSearchParams({
    client_id: keycloakConfig.clientId,
    redirect_uri: `${window.location.origin}/login`,
    response_type: 'code',
    scope: 'openid profile email',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return `${authorizeEndpoint}?${params.toString()}`;
}
