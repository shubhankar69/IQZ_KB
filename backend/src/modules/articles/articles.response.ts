import { ApiProperty } from '@nestjs/swagger';

/**
 * The share links of a secret article.
 *
 * A link lets any signed-in colleague open one `secret` article they
 * could not otherwise read. The token is the whole of a link's authority,
 * so it is in the answer to creating one and in no other answer.
 */

export class ShareLinkDto {
  @ApiProperty({
    description: "The link's id. A link is revoked by this id.",
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  id!: string;

  @ApiProperty({
    description: 'The article the link opens.',
    example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
  })
  articleId!: string;

  @ApiProperty({
    description: 'When the link was created.',
    example: '2026-01-01T00:00:00.000Z',
  })
  createdAt!: string;
}

export class CreatedShareLinkDto extends ShareLinkDto {
  @ApiProperty({
    description:
      'The token, to be put in the link as `/articles/<slug>?share=<token>`. ' +
      'It is returned once and never again: the server holds only its ' +
      'SHA-256, so a link that has been lost is replaced rather than recovered.',
    example: 'qjK8vN2pXw7rT4mY9cB1fH3gD5sA6kL8zP0eU2iO4wR6',
  })
  token!: string;
}
