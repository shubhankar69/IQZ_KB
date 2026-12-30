import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsString, MaxLength } from 'class-validator';
import { Optional } from '../../common/decorators/optional.decorator';

/**
 * The clients' HTTP contract.
 *
 * In their own file so that the controller and the service work with the
 * same types: the DTO is what arrives over HTTP, and the service takes
 * that shape rather than a hand-written copy of it.
 */
export class CreateClientDto {
  @ApiProperty({
    description:
      "The client's slug. It is the join between an identity provider " +
      'group and a client, so it has to be the one the group is named ' +
      'after. A slug that is already taken is refused with a 409.',
    maxLength: 80,
    example: 'northwind',
  })
  @IsString()
  @MaxLength(80)
  slug!: string;

  @ApiProperty({
    description: "The client's name.",
    maxLength: 160,
    example: 'Northwind',
  })
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({
    description: 'What the client is and what is worked on for them.',
    maxLength: 2000,
    example: 'Retail logistics. Checkout and fulfilment.',
  })
  @Optional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'Whether the client is active. A retired client is hidden from the ' +
      'ordinary lists but keeps everything it holds. Defaults to active.',
    type: Boolean,
    example: true,
  })
  @Optional()
  @IsBoolean()
  isActive?: boolean;
}

/**
 * An edit.
 *
 * The slug is deliberately absent: it is the join between a Keycloak
 * group and a client, and changing it would silently revoke everybody's
 * access.
 */
export class UpdateClientDto {
  @ApiPropertyOptional({
    description: "The client's name.",
    maxLength: 160,
    example: 'Northwind Retail',
  })
  @Optional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional({
    description: 'What the client is and what is worked on for them.',
    maxLength: 2000,
    example: 'Retail logistics. Checkout and fulfilment.',
  })
  @Optional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'Whether the client is active. A retired client is hidden from the ' +
      'ordinary lists but keeps everything it holds.',
    type: Boolean,
    example: true,
  })
  @Optional()
  @IsBoolean()
  isActive?: boolean;
}
