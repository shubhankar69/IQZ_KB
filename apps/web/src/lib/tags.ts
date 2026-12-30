import { TAG_KIND_LABELS, type TagKind } from '@iqz-kb/shared';

/**
 * How a tag kind is presented.
 *
 * The taxonomy is only useful if it is visible. A tag's kind tells a reader
 * whether it names a technology, a category, or an error code, and it is
 * the thing that makes the tag list scannable, so it is shown everywhere a
 * tag is shown rather than hidden in a tooltip.
 */
interface TagKindMeta {
  label: string;
  /** The chip's own colours. */
  className: string;
  /** A solid dot, for the places where a chip is too small for a label. */
  dotClassName: string;
}

/**
 * The colours of each tag kind.
 *
 * The labels come from the shared package, where the vocabulary lives;
 * only the presentation is the app's business.
 */
const TAG_KIND_META: Record<TagKind, Omit<TagKindMeta, 'label'>> = {
  technology: {
    className: 'border-primary/30 bg-primary/10 text-primary',
    dotClassName: 'bg-primary',
  },
  category: {
    className: 'border-success/30 bg-success/10 text-success',
    dotClassName: 'bg-success',
  },
  error_code: {
    className: 'border-warning/30 bg-warning/10 text-warning',
    dotClassName: 'bg-warning',
  },
  environment: {
    className: 'border-info/30 bg-info/10 text-info',
    dotClassName: 'bg-info',
  },
  layer: {
    className: 'border-info/30 bg-info/10 text-info',
    dotClassName: 'bg-info',
  },
  freeform: {
    className: 'border-border bg-muted text-muted-foreground',
    dotClassName: 'bg-muted-foreground',
  },
};

/**
 * How a tag kind is presented, with its label.
 */
export function tagKindMeta(kind: string): TagKindMeta {
  const meta = TAG_KIND_META[kind as TagKind] ?? TAG_KIND_META.freeform;
  const label = TAG_KIND_LABELS[kind as TagKind] ?? TAG_KIND_LABELS.freeform;

  return { ...meta, label };
}
