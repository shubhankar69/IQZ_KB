import { ApiProperty } from '@nestjs/swagger';
import { ROLES } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ClientSummaryDto } from '../../common/dto/domain.dto';

/**
 * The session's answers.
 *
 * The SPA holds an access token in memory for the length of the tab, and
 * the refresh token in an HttpOnly cookie that no script in the origin
 * can read. The session routes are the only ones that read the cookie,
 * and the only ones that talk to the identity provider's token endpoint.
 */

/**
 * The principal behind the current request.
 *
 * It is resolved from the database on every request rather than from the
 * token, so a role change or a revoked client grant takes effect at once
 * rather than at the next sign-in.
 */
class AuthMeUserDto implements AuthenticatedUser {
  @ApiProperty({ description: 'The user id.', format: 'uuid', example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c' })
  id!: string;

  @ApiProperty({
    description:
      'The subject the identity provider knows the user by. It is the join ' +
      'between the user and the identity provider.',
    example: '2b7c9d0e-1f2a-3b4c-5d6e-7f8091a2b3c4',
  })
  keycloakSub!: string;

  @ApiProperty({ description: 'The email address.', format: 'email', example: 'dev@iqz.test' })
  email!: string;

  @ApiProperty({ description: 'The name shown beside the user.', example: 'Dev Eloper' })
  displayName!: string;

  @ApiProperty({
    description:
      'The role in force. It decides what the user may do; the ' +
      'administrator may change it.',
    enum: [...ROLES],
    example: 'developer',
  })
  role!: AuthenticatedUser['role'];

  @ApiProperty({
    description:
      'The ids of the clients the user may see. An administrator sees ' +
      'every client, so the list is empty for one.',
    type: [String],
    format: 'uuid',
    example: [],
  })
  clientIds!: string[];
}

/**
 * Who the caller is and what they may see.
 */
export class AuthMeResponseDto {
  @ApiProperty({ description: 'The signed-in user.', type: AuthMeUserDto })
  user!: AuthenticatedUser;

  @ApiProperty({
    description:
      'The clients the user may see. The active ones only: a retired ' +
      'client is hidden from the ordinary lists.',
    type: [ClientSummaryDto],
  })
  clients!: ClientSummaryDto[];
}

/**
 * What a session route answers with.
 */
export class SessionResponseDto {
  @ApiProperty({
    description:
      'The access token. Send it as `Authorization: Bearer <token>`. The ' +
      'refresh token is not here: it is in the session cookie.',
    example: 'eyJhbGciOiJSUzI1NiIsInR5cCIgOiAiSldUIn0.eyJzdWIiOiIyYjdjOWQwZSJ9.signature',
  })
  accessToken!: string;

  @ApiProperty({
    description: 'How many seconds the access token has left.',
    example: 300,
  })
  expiresIn!: number;
}

/**
 * Where the browser goes to end the single sign-on session.
 */
export class LogoutResponseDto {
  @ApiProperty({
    description:
      'The URL that ends the session at the identity provider. The ' +
      'browser has to navigate to it: the session cannot be ended from ' +
      'inside the page.',
    example:
      'https://keycloak.example.com/realms/iqz-kb/protocol/openid-connect/logout?post_logout_redirect_uri=https%3A%2F%2Fapp.example.com%2Flogin&id_token_hint=...',
  })
  logoutUrl!: string;

  @ApiProperty({
    description:
      'Whether the refresh token was revoked at the identity provider. ' +
      'The local session is over either way, because the cookie is ' +
      'cleared either way. This is false when the identity provider ' +
      'could not be reached or refused the revocation, in which case ' +
      'the token is still live there until it expires or is used.',
    example: true,
  })
  revoked!: boolean;
}
