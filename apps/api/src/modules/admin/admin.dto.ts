import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Optional } from '../../common/decorators/optional.decorator';
import { ROLES, type Role } from '@iqz-kb/shared';

/**
 * The admin console's HTTP contract.
 */

/**
 * What an administrator may change about a user.
 *
 * The role is *pinned* rather than set: roles normally come from the
 * identity provider, and `null` hands the role back to it.
 */
export class UserPatchDto {
  /**
   * The role to pin locally. `null` hands the role back to the identity
   * provider.
   */
  @ApiPropertyOptional({
    description:
      'The role to pin on the account. `null` hands the role back to the ' +
      'identity provider, which is what an unpinning looks like. An ' +
      'administrator cannot change their own role, and the last active ' +
      'administrator cannot be demoted or deactivated.',
    nullable: true,
    enum: [...ROLES],
    example: 'editor',
  })
  @IsOptional()
  @IsIn(ROLES as unknown as string[])
  role?: Role | null;

  @ApiPropertyOptional({
    description:
      'Whether the account is active. A deactivated account cannot sign in. ' +
      'An administrator cannot deactivate their own account.',
    type: Boolean,
    example: true,
  })
  @Optional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: "The name shown beside the user.",
    maxLength: 160,
    example: 'Dev Eloper',
  })
  @Optional()
  @IsString()
  @MaxLength(160)
  displayName?: string;
}

/** Grant a user access to a client. */
export class GrantAccessDto {
  @ApiProperty({
    description: 'The user to grant the access to.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @IsUUID()
  userId!: string;

  @ApiProperty({
    description: 'The client to grant the access to.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @IsUUID()
  clientId!: string;
}
