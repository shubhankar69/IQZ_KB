/**
 * Display labels for the domain's closed vocabularies.
 *
 * The API and the SPA both need to say the same words for the same
 * things: "didn't work" rather than "did_not_work", "Client internal"
 * rather than "client_internal". When those words live next to the value
 * they describe, adding a value means editing every surface that mentions
 * it. When they live here, adding a value means editing one table.
 *
 * These are tables rather than `switch` statements on purpose: a new
 * status is a new row, not a new branch in every component that renders
 * one.
 */

import type { Role, TagKind, VerificationOutcome } from './permissions';

/** How a verification outcome is written for a person to read. */
export const VERIFICATION_OUTCOME_LABELS: Record<VerificationOutcome, string> = {
  worked: 'Worked',
  did_not_work: "Didn't work",
  different_cause: 'Different cause',
};

/** How a role is written for a person to read. */
export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  editor: 'Editor',
  developer: 'Developer',
  viewer: 'Viewer',
};

/** How a tag kind is written for a person to read. */
export const TAG_KIND_LABELS: Record<TagKind, string> = {
  technology: 'Technology',
  category: 'Category',
  error_code: 'Error code',
  environment: 'Environment',
  layer: 'Layer',
  freeform: 'Freeform',
};
