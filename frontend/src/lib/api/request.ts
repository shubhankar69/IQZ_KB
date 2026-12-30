import { http } from '../http';

/**
 * The request helpers.
 *
 * Every API call in the app goes through one of these four. They are the
 * only place that knows about the axios instance, so a change to the
 * transport (a different base URL, a different response envelope) is
 * one edit rather than one per endpoint.
 */

/** Query parameters, with empty values dropped. */
type QueryParams = Record<string, string | number | boolean | undefined | null>;

/**
 * Build the parameter object.
 *
 * `undefined`, `null` and empty strings are dropped rather than sent as
 * `?q=`, because the API treats an empty string as a real value for some
 * parameters and ignores it for others. Dropping them here means a
 * caller can pass a value straight through without checking it first.
 */
function params(values: QueryParams): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    result[key] = value;
  }

  return result;
}

export const get = <T>(path: string, query?: QueryParams) =>
  http.get<T>(path, { params: query ? params(query) : undefined }).then((response) => response.data);

export const post = <T>(path: string, body?: unknown) =>
  http.post<T>(path, body).then((response) => response.data);

export const patch = <T>(path: string, body: unknown) =>
  http.patch<T>(path, body).then((response) => response.data);

export const del = <T>(path: string, query?: QueryParams) =>
  http.delete<T>(path, { params: query ? params(query) : undefined }).then((response) => response.data);
