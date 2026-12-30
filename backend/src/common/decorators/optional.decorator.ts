import {
  registerDecorator,
  ValidateIf,
  type ValidationOptions,
} from 'class-validator';

/**
 * Optional, but not null.
 *
 * `@IsOptional()` from class-validator skips validation when the value is
 * `null` *or* `undefined`. That is too permissive for most fields: it lets
 * a request carry `{"name": null}` past the edge and into the service,
 * where it becomes either a `TypeError` on a method call or a write of
 * `null` into a `NOT NULL` column. Both surface as a 500, which tells the
 * caller nothing about what they got wrong.
 *
 * The distinction that matters is between "the field was not mentioned" and
 * "the field was mentioned and is null". The first is fine: the field
 * keeps its current value. The second is a mistake worth rejecting, and
 * the rejection belongs at the edge, where it can be a 400 with a message.
 *
 * A field that genuinely accepts `null` (one where `null` means "clear
 * this") declares that in its type (`?: string | null`) and uses
 * `@IsOptional()` as before. The type and the validation then agree, which
 * is the point: §15.2 says the DTO is the module's HTTP contract and the
 * service receives *that* type. A field typed `?: string` does not accept
 * null, and now it says so at the boundary.
 *
 * Used as a drop-in for `@IsOptional()`:
 *
 *     @Optional()
 *     @IsString()
 *     name?: string;
 */
export function Optional(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    /**
     * The conditional.
     *
     * It runs before the other validators, so an absent field skips them
     * entirely. A `null` is *not* skipped by it: it falls through to the
     * validators below, which reject it.
     */
    ValidateIf((_object, value) => value !== undefined, options)(
      target,
      propertyKey,
    );

    /**
     * The message.
     *
     * A null is rejected by whichever validator runs next (`@IsString()`
     * first, then `@MaxLength()`), so without this the caller would be told
     * the value "must be shorter than or equal to 500 characters", which is
     * not what went wrong. This adds a message that names the real problem,
     * and it is registered first so it leads the list of messages.
     */
    registerDecorator({
      name: 'optionalNotNull',
      target: target.constructor,
      propertyName: propertyKey as string,
      constraints: [],
      options,
      validator: {
        validate: (value: unknown) => value !== null,
        defaultMessage: (args) =>
          `${args?.property ?? 'value'} must not be null. Omit the field to leave it unchanged`,
      },
    });
  };
}
