import type { Tag } from '@iqz-kb/shared';
import { cn } from '../lib/cn';
import { tagKindMeta } from '../lib/tags';

export function TagChips({
  tags,
  onRemove,
  limit,
}: {
  tags: Tag[];
  onRemove?: (tag: Tag) => void;
  limit?: number;
}) {
  const shown = limit ? tags.slice(0, limit) : tags;
  const hidden = limit ? tags.length - shown.length : 0;

  if (tags.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {shown.map((tag) => {
        const meta = tagKindMeta(tag.kind);
        return (
          <span
            key={tag.id}
            title={`${meta.label} tag`}
            className={cn(
              'inline-flex items-center gap-1 rounded-chip border px-1.5 py-px text-2xs leading-4',
              meta.className,
            )}
          >
            {tag.displayName}
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(tag)}
                aria-label={`Remove ${tag.displayName}`}
                className="leading-none opacity-60 transition-opacity hover:opacity-100"
              >
                ×
              </button>
            )}
          </span>
        );
      })}

      {hidden > 0 && <span className="text-2xs text-muted-foreground">+{hidden}</span>}
    </div>
  );
}
