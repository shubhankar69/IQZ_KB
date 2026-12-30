import { describe, expect, it } from 'vitest';
import { JwtVerifierService } from './jwt-verifier.service';
import type { AppConfig } from '../../config/configuration';

/**
 * The roles a token carries.
 *
 * The realm is shared with another application, so a realm role is not
 * this application's to read: a realm role named `admin` is ambiguous
 * there, and the shipped realm granted `developer` to every new user.
 * A client role is namespaced to `iqz-kb-web` and is this application's
 * and nobody else's.
 *
 * The fallback is therefore off by default. A deployment whose realm
 * genuinely holds this application's roles can turn it on, and the
 * difference is the whole point of the switch.
 */
function verifier(allowRealmRoles: boolean): JwtVerifierService {
  const config = {
    keycloak: {
      clientId: 'iqz-kb-web',
      issuer: 'http://localhost:8080/realms/dev-realm',
      jwksUri: 'http://localhost:8080/realms/dev-realm/protocol/openid-connect/certs',
      expectedAudience: 'iqz-kb-web',
      allowRealmRoles,
    },
  } as unknown as AppConfig;

  return new JwtVerifierService(config);
}

describe('the roles a token carries', () => {
  it("reads the roles of this application's own client", () => {
    const service = verifier(false);

    const roles = service['extractRoles']({
      resource_access: { 'iqz-kb-web': { roles: ['editor'] } },
      realm_access: { roles: ['admin'] },
    });

    expect(roles).toEqual(['editor']);
  });

  it('ignores the realm roles', () => {
    const service = verifier(false);

    const roles = service['extractRoles']({
      realm_access: { roles: ['admin', 'developer'] },
    });

    // A token with no client role carries no application role, and the
    // user is provisioned as the safe default.
    expect(roles).toEqual([]);
  });

  it('reads the realm roles when the deployment asks for it', () => {
    const service = verifier(true);

    const roles = service['extractRoles']({
      realm_access: { roles: ['developer'] },
    });

    expect(roles).toEqual(['developer']);
  });

  it('ignores the roles of another client in the same realm', () => {
    const service = verifier(true);

    const roles = service['extractRoles']({
      resource_access: { 'some-other-app': { roles: ['admin'] } },
    });

    expect(roles).toEqual([]);
  });
});
