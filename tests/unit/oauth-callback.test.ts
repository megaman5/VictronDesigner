/** @vitest-environment node */
import express from 'express';
import { expect, it, vi } from 'vitest';
import { handleOAuthCallbackError, oauthReturnPath } from '../../server/oauth-callback';

it('redirects a failed token exchange to a recoverable sign-in page', async () => {
  const app = express();
  app.get('/callback', (_req, _res, next) => next(Object.assign(new Error('Bad Request'), { name: 'TokenError' })), handleOAuthCallbackError);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/callback`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/?auth=failed');
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it('only accepts a local return path', () => {
  expect(oauthReturnPath('/observability-admin?tab=errors')).toBe('/observability-admin?tab=errors');
  for (const path of ['https://example.com', '//example.com', '/\\example.com', '/\r\nLocation: bad', null]) expect(oauthReturnPath(path)).toBe('/');
});

it('logs allowlisted OAuth reason codes without provider payloads or secrets', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const redirect = vi.fn();
  try {
    const error = { name: 'TokenError', status: 400, code: 'invalid_grant', message: 'private auth code', data: 'private access token' };
    handleOAuthCallbackError(error, {} as any, { redirect } as any, vi.fn());
    expect(warn).toHaveBeenLastCalledWith('[auth] Google callback failed', { name: 'TokenError', status: 400, code: 'invalid_grant' });
    handleOAuthCallbackError({ ...error, name: 'private name', status: 'private status', code: 'private code' }, {} as any, { redirect } as any, vi.fn());
    expect(warn).toHaveBeenLastCalledWith('[auth] Google callback failed', { name: 'OtherError', status: undefined, code: 'unknown' });
    for (const name of ['UserInfoError', 'GooglePlusAPIError']) {
      handleOAuthCallbackError({ ...error, name, code: 'redirect_uri_mismatch' }, {} as any, { redirect } as any, vi.fn());
      expect(warn).toHaveBeenLastCalledWith('[auth] Google callback failed', { name, status: 400, code: 'redirect_uri_mismatch' });
    }
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private');
    expect(redirect).toHaveBeenCalledWith('/?auth=failed');
  } finally { warn.mockRestore(); }
});
