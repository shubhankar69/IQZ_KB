import { ApiProperty } from '@nestjs/swagger';

/**
 * The answer to a client's removal.
 *
 * A client takes its projects with it when it goes, so the answer says
 * how many there were.
 */
export class ClientRemoveResultDto {
  @ApiProperty({
    description: 'Always true. The client was removed.',
    example: true,
  })
  ok!: boolean;

  @ApiProperty({
    description:
      'How many projects went with it. They are stamped and hidden rather ' +
      'than removed, so the deletion is on the record.',
    example: 2,
  })
  removedProjects!: number;
}
