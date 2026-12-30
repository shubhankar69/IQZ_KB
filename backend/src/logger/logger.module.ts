import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/configuration';
import { newRequestId, requestIdFromHeader } from '../common/logging/request-context';
import { REDACT_OPTIONS } from './redaction';

/**
 * The log.
 *
 * The application writes structured JSON to stdout. That is the whole of
 * the format decision, and it is made here so that every line the
 * application writes has the same shape: the same fields, in the same
 * place, whatever wrote it.
 *
 * Three things are settled by this module:
 *
 *   - **What a line looks like.** JSON, with the level, the time, the
 *     service and the environment on every line, so that a line can be
 *     found by any of them.
 *   - **What never reaches a line.** The redaction list below. It is
 *     here rather than at each call site because a rule that is written
 *     once is a rule that cannot be forgotten at one call site.
 *   - **How loud it is.** The level comes from the configuration, so a
 *     deployment says how much it wants to hear.
 *
 * The application does not write to a file and does not talk to a
 * collector. It writes to stdout, and whatever runs the process decides
 * where that goes. That is deliberate: the log has to keep working when
 * the collector does not, and a process that cannot log because its log
 * destination is down is a process nobody can diagnose.
 *
 * The module is global, so that a service which writes to the log does
 * not have to know that the log comes from a logging module, and the
 * module that provides it does not have to be imported into every module
 * that writes.
 */
export const APP_LOGGER_MODULE = {
  ...LoggerModule.forRootAsync({
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig) => ({
      pinoHttp: {
        /**
         * How loud. A level is written when it is at least as severe as
         * this one, so `info` writes `info`, `warn` and `error`.
         */
        level: config.logLevel,

        /**
         * The fields that are on every line whatever wrote it.
         *
         * The service and the environment are here because a log that
         * does not say which service wrote it cannot be read when there
         * is more than one.
         */
        base: {
          service: 'iqz-kb-api',
          env: config.nodeEnv,
        },

        /**
         * The time, in UTC and in a format a machine can read.
         *
         * The local time of the machine that wrote the line is not
         * usable: two machines in two zones write two different times for
         * the same moment, and a line that says `2:15:49 pm` does not say
         * whether that was before or after the change of clocks.
         */
        timestamp: pino.stdTimeFunctions.isoTime,

        /**
         * The level, as a name rather than a number.
         *
         * A number is compact and unreadable. `{"level":30}` tells a
         * reader nothing; `{"level":"warn"}` tells them everything.
         */
        formatters: {
          level: (label) => ({ level: label }),
        },

        /**
         * What never reaches a line.
         *
         * The list is in `redaction.ts` and is applied by the logger
         * itself, so it holds for every path into the log. The header
         * paths are exact, and the credential paths cover the top level
         * of a record and three levels down, which is as deep as a
         * record goes.
         */
        redact: REDACT_OPTIONS,

        /**
         * The request is logged by the middleware rather than here.
         *
         * The middleware runs before the guards, so it sees every
         * request, including the ones a guard refused. A log written here
         * would know the route and the time and nothing else.
         */
        autoLogging: false,

        /**
         * What is written about a request.
         *
         * The default writes the headers and the query string. The
         * headers are where a credential that nobody thought to redact
         * would be, and the query string is whatever the caller typed:
         * a search term, a token pasted into a parameter, a newline that
         * forges a line. Neither is worth the risk.
         *
         * The path is written without its query string, which is the
         * path the caller asked for rather than what they sent.
         */
        serializers: {
          req: (req: { id?: string; method?: string; url?: string }) => ({
            id: req.id,
            method: req.method,
            url: typeof req.url === 'string' ? req.url.split('?')[0] : req.url,
          }),
          res: (res: { statusCode?: number }) => ({
            statusCode: res.statusCode,
          }),
        },

        /**
         * The id of the request.
         *
         * The id the caller sent is taken when it looks like one, and a
         * fresh one is made otherwise, so that a caller can trace a
         * request across services without being able to say anything
         * about it that is not already true.
         */
        genReqId: (req) => {
          const request = req as { requestId?: string; id?: string };
          if (request.requestId) return request.requestId;
          if (request.id) return request.id;

          const incoming = requestIdFromHeader(
            (req as { headers?: Record<string, string | string[] | undefined> }).headers?.[
              'x-request-id'
            ],
          );
          if (incoming) return incoming;

          return newRequestId();
        },

        /**
         * The id on every line written while the request is being
         * handled.
         *
         * The logger the request carries is a child of the root one, so
         * this is on every line it writes without each call site having
         * to remember it.
         */
        customProps: (req) => {
          const request = req as { id?: string; requestId?: string };
          return { request_id: request.requestId ?? request.id ?? null };
        },

        /**
         * The form a person reads, for a developer watching a terminal
         * and nowhere else.
         *
         * The form a collector has to parse is not the form a person
         * wants to read, and a production deployment is read by a
         * collector.
         */
        transport: config.logPretty
          ? {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
                ignore: 'pid,hostname',
                singleLine: false,
              },
            }
          : undefined,
      },
    }),
  }),

  global: true,
};
