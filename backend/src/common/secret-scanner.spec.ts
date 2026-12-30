import { describe, expect, it } from 'vitest';
import { containsSecrets, scanForSecrets } from './secret-scanner';

describe('scanForSecrets', () => {
  it('flags an AWS access key id', () => {
    const findings = scanForSecrets('AWS key AKIAIOSFODNN7EXAMPLE here');

    expect(findings.some((f) => f.pattern === 'AWS access key id')).toBe(true);
  });

  it('flags a bearer token in an authorization header', () => {
    const findings = scanForSecrets(
      'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789',
    );

    expect(findings.some((f) => f.pattern === 'Authorization bearer header')).toBe(true);
  });

  it('flags a private key block', () => {
    const findings = scanForSecrets('-----BEGIN RSA PRIVATE KEY-----\nMIIEow');

    expect(findings.some((f) => f.pattern === 'Private key block')).toBe(true);
  });

  it('flags a password in a connection string', () => {
    const findings = scanForSecrets(
      'jdbc:postgresql://db:5432/app?user=app&password=SuperSecret123',
    );

    expect(findings.some((f) => f.pattern === 'Password in connection string')).toBe(true);
  });

  it('does not flag ordinary prose', () => {
    const findings = scanForSecrets(
      'The service started but the health check failed. Check the deployment configuration.',
    );

    expect(findings).toHaveLength(0);
  });

  it('redacts the secret rather than reproducing it', () => {
    const findings = scanForSecrets('AKIAIOSFODNN7EXAMPLE');

    expect(findings[0]?.sample).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('reports the line the finding occurred on', () => {
    const findings = scanForSecrets('line one\nline two\nAKIAIOSFODNN7EXAMPLE');

    expect(findings[0]?.line).toBe(3);
  });
});

describe('containsSecrets', () => {
  it('is true when a secret is present', () => {
    expect(containsSecrets('AKIAIOSFODNN7EXAMPLE')).toBe(true);
  });

  it('is false for clean content', () => {
    expect(containsSecrets('nothing sensitive here')).toBe(false);
  });
});
