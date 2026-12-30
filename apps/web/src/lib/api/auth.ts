import type { AuthMeResponse } from '@iqz-kb/shared';
import { get } from './request';

/**
 * Who am I.
 *
 * The API is authoritative for the role and the client grants. The token
 * only fills the gap before this returns.
 */
export const authApi = {
  me: () => get<AuthMeResponse>('/auth/me'),
};
