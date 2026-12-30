import type { DataClassification } from '@iqz-kb/shared';
import { CLASSIFICATION_LABELS, CLASSIFICATION_SHORT_LABELS } from '@iqz-kb/shared';
import { Badge } from './ui/badge';
import type { VariantProps } from 'class-variance-authority';
import type { badgeVariants } from './ui/badge';

const VARIANT_BY_CLASSIFICATION: Record<
  DataClassification,
  NonNullable<VariantProps<typeof badgeVariants>['variant']>
> = {
  general_knowledge: 'neutral',
  client_internal: 'primary',
  client_confidential: 'warning',
  secret: 'destructive',
};

/**
 * The classification badge.
 *
 * Every article and every search result carries one. It is deliberately
 * high-contrast: a developer skimming results needs to see at a glance that
 * an article is restricted.
 */
export function ClassificationBadge({
  classification,
  compact = false,
}: {
  classification: DataClassification;
  compact?: boolean;
}) {
  const label = CLASSIFICATION_LABELS[classification] ?? classification;

  return (
    <Badge variant={VARIANT_BY_CLASSIFICATION[classification]} title={`Data classification: ${label}`}>
      {compact ? CLASSIFICATION_SHORT_LABELS[classification] : label}
    </Badge>
  );
}
