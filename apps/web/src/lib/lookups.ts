import {
  CLASSIFICATION_LABELS,
  DATA_CLASSIFICATIONS,
  VERIFICATION_OUTCOME_LABELS,
  type ArticleStatus,
  type VerificationOutcome,
} from '@iqz-kb/shared';
import type { BadgeVariant } from '../components/ui/badge';

/**
 * The lookup tables.
 *
 * Every place that has to answer "what does this status look like?" or
 * "which outcomes are there?" reads the answer from here. Written inline,
 * the same question gets answered slightly differently in each place:
 * two mappings for one set of values is how a card ends up showing
 * `client_internal` where a badge should say "Client internal".
 */

/** How an article's status is coloured. */
export const STATUS_BADGE_VARIANT: Record<ArticleStatus, BadgeVariant> = {
  draft: 'warning',
  published: 'success',
  outdated: 'warning',
  archived: 'neutral',
};

/** The classification choices in the editor. */
export const CLASSIFICATION_OPTIONS = DATA_CLASSIFICATIONS.map((value) => ({
  value,
  label: CLASSIFICATION_LABELS[value],
}));

/** The outcomes a developer can report for a fix. */
export const VERIFICATION_OPTIONS: Array<{
  value: VerificationOutcome;
  label: string;
  className: string;
}> = [
  {
    value: 'worked',
    label: VERIFICATION_OUTCOME_LABELS.worked,
    className: 'border-success/40 bg-success/10 text-success',
  },
  {
    value: 'did_not_work',
    label: VERIFICATION_OUTCOME_LABELS.did_not_work,
    className: 'border-destructive/40 bg-destructive/10 text-destructive',
  },
  {
    value: 'different_cause',
    label: VERIFICATION_OUTCOME_LABELS.different_cause,
    className: 'border-warning/40 bg-warning/10 text-warning',
  },
];

/**
 * The lifecycle actions available for an article in a given state.
 *
 * The rules are in a table rather than in a chain of conditions in the
 * component, because the rules are about *statuses*: there are four of
 * them, and a new one is a new row.
 *
 * A list rather than a flag for each action, because every action has
 * an opposite: an article can be marked outdated and marked current
 * again, archived and restored, and a table of flags grows a column for
 * each one of them.
 */
export type ArticleAction =
  | 'publish'
  | 'markOutdated'
  | 'markCurrent'
  | 'archive'
  | 'restore';

export const ARTICLE_ACTIONS: Record<ArticleStatus, ArticleAction[]> = {
  // A draft has not been published yet, so it needs publishing rather than
  // marking outdated, but it can still be taken out of circulation.
  draft: ['publish', 'archive'],
  // A published article can be flagged as out of date, or taken out of
  // circulation altogether.
  published: ['markOutdated', 'archive'],
  // An outdated article can be marked current again: a curator who marked
  // it by mistake, or before the fix was checked again, has to be able to
  // undo it. Archiving it would hide it entirely.
  outdated: ['markCurrent', 'archive'],
  // An archived article can be brought back into circulation, for the
  // same reason.
  archived: ['restore'],
};
