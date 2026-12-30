import { authApi } from './auth';
import { clientApi } from './clients';
import { articleApi } from './articles';
import { searchApi } from './search';
import { tagApi } from './tags';
import { feedbackApi } from './feedback';
import { attachmentApi } from './attachments';
import { analyticsApi } from './analytics';
import { adminApi } from './admin';
import { browseApi } from './browse';

/**
 * The API surface.
 *
 * Each domain has its own module, and this file is the seam that joins
 * them. The modules stay separate so a change to the tag endpoints cannot
 * touch the attachment ones; the facade stays flat so a component asks
 * for `api.articles()` rather than knowing which module it lives in.
 *
 * The type of each domain's requests is exported from its own module, so
 * the shape of a payload is written down next to the endpoint that takes
 * it rather than inline at the call site.
 */
export const api = {
  ...authApi,
  ...clientApi,
  ...articleApi,
  ...searchApi,
  ...tagApi,
  ...feedbackApi,
  ...attachmentApi,
  ...analyticsApi,
  ...adminApi,
  ...browseApi,
};
