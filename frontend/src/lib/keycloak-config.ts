/**
 * Keycloak connection details, read from Vite env vars at build time.
 * Falling back to `localhost` is fine for dev, but operators MUST set these
 * in any other environment, otherwise the SPA will silently ship pointing at
 * the dev server.
 */
const keycloakConfig = {
  url:
    (import.meta.env.VITE_KEYCLOAK_URL as string | undefined)?.trim() ||
    'http://localhost:8080',
  realm:
    (import.meta.env.VITE_KEYCLOAK_REALM as string | undefined)?.trim() || 'dev-realm',
  clientId:
    (import.meta.env.VITE_KEYCLOAK_CLIENT_ID as string | undefined)?.trim() ||
    'iqz-kb-web',
};

/**
 * Build-time safety net: warn in non-development builds if the operator
 * forgot to configure a real Keycloak URL. Refusing to build is too
 * aggressive, so this warns loudly instead.
 */
if (import.meta.env.PROD && keycloakConfig.url.startsWith('http://localhost')) {
  // eslint-disable-next-line no-console
  console.warn(
    '[config] VITE_KEYCLOAK_URL is unset or points at localhost in a production build. ' +
      'Set VITE_KEYCLOAK_URL, VITE_KEYCLOAK_REALM and VITE_KEYCLOAK_CLIENT_ID before deploying.',
  );
}

export const authorizeEndpoint = `${keycloakConfig.url}/realms/${keycloakConfig.realm}/protocol/openid-connect/auth`;

export default keycloakConfig;
