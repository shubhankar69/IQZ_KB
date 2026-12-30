import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * The sign-in the SPA hands over.
 *
 * The browser did the authorization-code flow with PKCE; what arrives
 * here is the code and the half of the pair that only the browser has.
 * The API exchanges them at Keycloak and keeps the refresh token.
 */
export class ExchangeSessionDto {
  @ApiProperty({
    description:
      'The authorization code the identity provider issued. It is spent ' +
      'once: an exchange with a code that has already been used is ' +
      'refused.',
    minLength: 1,
    maxLength: 1024,
    example: 'd1f4c9b2-7a63-4e58-9f0a-2c8b6d5e1a73',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  code!: string;

  @ApiProperty({
    description:
      'The PKCE verifier: the half of the pair that only the browser has. ' +
      'The API exchanges the code with it and keeps the refresh token.',
    minLength: 20,
    maxLength: 256,
    example: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  })
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  codeVerifier!: string;
}
