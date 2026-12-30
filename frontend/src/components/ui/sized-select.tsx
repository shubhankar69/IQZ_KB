import type { ComponentProps } from 'react';
import { Select } from './form';
import { cn } from '../../lib/cn';

/**
 * A fixed-width select.
 *
 * The `Select` primitive fills its container: the wrapper around it is
 * `w-full` so it can be used inside a form field. In a table row that
 * would make the select swallow the whole row, so the width is set on a
 * wrapper here instead.
 */
export function SizedSelect({ className, ...props }: ComponentProps<typeof Select>) {
  return (
    <span className={cn('block shrink-0', className)}>
      <Select {...props} />
    </span>
  );
}
