import { BadRequestException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';
import type { AppConfig } from '../../config/configuration';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { RefusalException } from '../refusal';
import type { SecurityAuditLoggerService } from '../security-audit-logger.service';

/**
 * The filter that catches everything.
 *
 * Two things are under test: that the caller gets the answer the
 * framework would have given, and that the log says what happened
 * without saying more than it should.
 */
function build() {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  } as unknown as PinoLogger;

  const reply = vi.fn();
  const end = vi.fn();
  const isHeadersSent = vi.fn().mockReturnValue(false);

  const adapterHost = {
    httpAdapter: { reply, end, isHeadersSent },
  } as unknown as HttpAdapterHost;

  const config = { nodeEnv: 'production' } as unknown as AppConfig;

  /**
   * The security events, watched: a refusal the application made itself
   * is recorded, and the filter is where that happens.
   */
  const security = {
    record: vi.fn(async () => {}),
  } as unknown as SecurityAuditLoggerService;

  const filter = new AllExceptionsFilter(logger, adapterHost, security, config);

  const request = {
    method: 'GET',
    route: { path: '/api/articles/:id' },
    ip: '10.0.0.1',
    user: { id: 'u1' },
  };

  const response = {};

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as never;

  return { filter, logger, reply, end, host, security };
}

describe('the filter that catches everything', () => {
  it('answers a bad request with the status and the body the framework would', () => {
    const { filter, reply, host } = build();

    filter.catch(new BadRequestException('that is not a number'), host);

    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0][2]).toBe(400);
    expect(reply.mock.calls[0][1]).toMatchObject({ statusCode: 400 });
  });

  it('answers a refusal with the framework\'s body', () => {
    const { filter, reply, host } = build();

    filter.catch(new ForbiddenException('Not signed in'), host);

    expect(reply.mock.calls[0][2]).toBe(403);
    expect(reply.mock.calls[0][1]).toMatchObject({ statusCode: 403 });
  });

  it('answers an error it does not recognise with a generic message', () => {
    const { filter, reply, host } = build();

    filter.catch(new Error('the database is on fire and the table is users'), host);

    expect(reply.mock.calls[0][2]).toBe(500);
    expect(reply.mock.calls[0][1]).toEqual({
      statusCode: 500,
      message: 'Internal server error',
    });
  });

  it('does not write a refusal down, because the place that refused it already did', () => {
    const { filter, logger, host } = build();

    filter.catch(new ForbiddenException('Not signed in'), host);

    expect(logger.error).not.toHaveBeenCalled();
  });

  /**
   * A refusal made inside a service used to leave only a status code on
   * the record. The reason travels with the exception, and it is written
   * down here, where the request is.
   */
  it('records a refusal the application made itself, with its reason', async () => {
    const { filter, security, host } = build();

    await filter.catch(
      new RefusalException('not_the_author_or_editor', 'Only the author or an editor can.'),
      host,
    );

    expect(security.record).toHaveBeenCalledTimes(1);
    expect((security.record as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'auth.denied',
      outcome: 'denied',
      reason: 'not_the_author_or_editor',
      actorId: 'u1',
      sourceIp: '10.0.0.1',
      route: '/api/articles/:id',
      method: 'GET',
    });
  });

  /**
   * The guard writes its own refusals down, so the filter must not write
   * them again.
   */
  it('does not record a refusal twice', async () => {
    const { filter, security, host } = build();

    await filter.catch(new ForbiddenException('Not signed in'), host);

    expect(security.record).not.toHaveBeenCalled();
  });

  it('writes an error it did not expect down', () => {
    const { filter, logger, host } = build();

    filter.catch(new Error('the database is on fire'), host);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect((logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'http.request_failed',
      outcome: 'error',
      status: 500,
      route: '/api/articles/:id',
      actor_id: 'u1',
      source_ip: '10.0.0.1',
    });
  });

  it('does not put the stack in the record in production', () => {
    const { filter, logger, host } = build();

    filter.catch(new Error('the database is on fire'), host);

    const record = (logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<
      string,
      unknown
    >;

    expect(record.stack).toBeUndefined();
  });

  it('answers an error whose status is not the default with that status', () => {
    const { filter, reply, host } = build();

    filter.catch(new HttpException('gone', HttpStatus.GONE), host);

    expect(reply.mock.calls[0][2]).toBe(410);
  });

  /**
   * A Row Level Security refusal is an authorization decision.
   *
   * The policies on the tables are the backstop for the access model, and
   * they refuse a write that the caller may not make with a `42501`.
   * That is the backstop working: the server is not broken, the request
   * was. Answered as a 500 it told the caller the service had failed,
   * and it put what is really an authorization decision into the error
   * log and the 500 counter.
   */
  it('answers a refused privilege with a 403 rather than a 500', async () => {
    const { filter, reply, host } = build();

    await filter.catch(insufficientPrivilege(), host);

    expect(reply.mock.calls[0][2]).toBe(403);
    expect(reply.mock.calls[0][1]).toMatchObject({ statusCode: 403 });
  });

  it('does not record a refused privilege as a server error', async () => {
    const { filter, logger, host } = build();

    await filter.catch(insufficientPrivilege(), host);

    expect(logger.error).not.toHaveBeenCalled();
  });

  /**
   * A refusal the database made is a refusal too.
   *
   * Every refusal the application makes is written down, because the
   * place that made it knows why. The refusal the policies make arrives
   * as a database error, and it used to reach neither the audit trail
   * nor the error log, so a caller probing the write policies produced
   * 403s with no trace at all.
   */
  it('records a refused privilege as a denial', async () => {
    const { filter, security, host } = build();

    await filter.catch(insufficientPrivilege(), host);

    expect(security.record).toHaveBeenCalledTimes(1);
    expect((security.record as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'auth.denied',
      outcome: 'denied',
      reason: 'row_level_security',
      actorId: 'u1',
      route: '/api/articles/:id',
    });
  });
});

/**
 * The error Postgres raises when a policy refuses a write.
 */
function insufficientPrivilege(): Error {
  const error = new Error('new row violates row-level security policy for table "projects"');

  Object.assign(error, { code: '42501' });

  return error;
}
