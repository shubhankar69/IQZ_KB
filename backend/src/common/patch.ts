import { BadRequestException } from '@nestjs/common';

/**
 * A patch that changes nothing is a mistake, not a no-op.
 *
 * The clients, the projects and the tags each build a patch from a
 * partial update, and each of them needs the same rule: if the caller
 * sent nothing, say so rather than writing a row that is identical to the
 * one already there. The articles need it too, and they have it.
 *
 * The rule is here rather than at each call site because a rule that is
 * written once is a rule that cannot be forgotten at one call site.
 */
export function assertPatchNotEmpty(patch: Record<string, unknown>): void {
  if (Object.keys(patch).length === 0) {
    throw new BadRequestException('Nothing to change.');
  }
}
