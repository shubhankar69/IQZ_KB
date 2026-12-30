import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Optional } from '../../common/decorators/optional.decorator';
import {
  PROJECT_MAX_TECH_STACK,
  PROJECT_STATUSES,
  PROJECT_TECH_STACK_MAX_LENGTH,
  type ProjectStatus,
} from '@iqz-kb/shared';

/**
 * The projects' HTTP contract.
 *
 * The lengths are the ones the clients' contract already uses, because a
 * project and its client are the same kind of thing and two sets of
 * numbers for them would be two sets of answers.
 */
export class CreateProjectDto {
  @ApiProperty({
    description: 'The client the project belongs to.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @IsUUID()
  clientId!: string;

  /**
   * The project's address inside its client.
   *
   * It is the join between a Keycloak group and a project, so it is short
   * and it is fixed once the project exists.
   */
  @ApiProperty({
    description:
      "The project's address inside its client. It is the join between an " +
      'identity provider group and a project, so it is fixed once the ' +
      'project exists. A slug that is already taken under the same client ' +
      'is refused with a 409.',
    maxLength: 80,
    example: 'checkout-service',
  })
  @IsString()
  @MaxLength(80)
  slug!: string;

  @ApiProperty({
    description: "The project's name.",
    maxLength: 160,
    example: 'Checkout service',
  })
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({
    description: 'What the project is.',
    maxLength: 2000,
    example: 'The web checkout.',
  })
  @Optional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'The repository the project lives in. The field is declared as ' +
      'nullable, but the validation refuses a null, so a repository is ' +
      'either given or left alone.',
    type: String,
    maxLength: 500,
    example: 'https://git.example.com/northwind/checkout-service',
  })
  @Optional()
  @IsString()
  @MaxLength(500)
  repoUrl?: string | null;

  @ApiPropertyOptional({
    description:
      'The technologies the project is built with. Each entry is at most ' +
      `${PROJECT_TECH_STACK_MAX_LENGTH} characters and there are at most ` +
      `${PROJECT_MAX_TECH_STACK} of them.`,
    type: [String],
    maxItems: PROJECT_MAX_TECH_STACK,
    example: ['Spring Boot 3.2', 'Postgres 15'],
  })
  @Optional()
  @IsArray()
  @ArrayMaxSize(PROJECT_MAX_TECH_STACK)
  @IsString({ each: true })
  @MaxLength(PROJECT_TECH_STACK_MAX_LENGTH, { each: true })
  techStack?: string[];

  /**
   * The lifecycle state of the project.
   *
   * A closed vocabulary, because the state decides how the project is
   * treated: a retired project is not one to put new articles under. A
   * free-text status would be a state nobody knows how to read.
   */
  @ApiPropertyOptional({
    description:
      'Where the project is in its life. A retired project is not one to ' +
      'put new articles under.',
    enum: [...PROJECT_STATUSES],
    example: 'active',
  })
  @Optional()
  @IsIn(PROJECT_STATUSES as unknown as string[])
  status?: ProjectStatus;
}

/**
 * An edit.
 *
 * The client and the slug are fixed: a project does not move between
 * clients, and its slug is its address.
 */
export class UpdateProjectDto {
  @ApiPropertyOptional({
    description: "The project's name.",
    maxLength: 160,
    example: 'Checkout service',
  })
  @Optional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional({
    description: 'What the project is.',
    maxLength: 2000,
    example: 'The web checkout.',
  })
  @Optional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'The repository the project lives in. The field is declared as ' +
      'nullable, but the validation refuses a null, so a repository is ' +
      'either given or left alone.',
    type: String,
    maxLength: 500,
    example: 'https://git.example.com/northwind/checkout-service',
  })
  @Optional()
  @IsString()
  @MaxLength(500)
  repoUrl?: string | null;

  @ApiPropertyOptional({
    description:
      'The technologies the project is built with. Each entry is at most ' +
      `${PROJECT_TECH_STACK_MAX_LENGTH} characters and there are at most ` +
      `${PROJECT_MAX_TECH_STACK} of them.`,
    type: [String],
    maxItems: PROJECT_MAX_TECH_STACK,
    example: ['Spring Boot 3.2', 'Postgres 15'],
  })
  @Optional()
  @IsArray()
  @ArrayMaxSize(PROJECT_MAX_TECH_STACK)
  @IsString({ each: true })
  @MaxLength(PROJECT_TECH_STACK_MAX_LENGTH, { each: true })
  techStack?: string[];

  @ApiPropertyOptional({
    description:
      'Where the project is in its life. A retired project is not one to ' +
      'put new articles under.',
    enum: [...PROJECT_STATUSES],
    example: 'active',
  })
  @Optional()
  @IsIn(PROJECT_STATUSES as unknown as string[])
  status?: ProjectStatus;
}
