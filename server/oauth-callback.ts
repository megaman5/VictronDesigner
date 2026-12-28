import type { ErrorRequestHandler } from 'express';

export function oauthReturnPath(value: unknown): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\r\n]/.test(value) ? value : '/';
}

/** Expired/replayed authorization codes should offer retry, rather than a 500 page. */
export const handleOAuthCallbackError: ErrorRequestHandler = (error, _req, res, _next) => {
  // Passport TokenError exposes the provider's reason in `code`. Never log the
  // message, token response, request URL, or arbitrary provider-supplied text.
  const codes = ['invalid_grant', 'invalid_client', 'invalid_request', 'unauthorized_client', 'unsupported_grant_type', 'invalid_scope', 'access_denied', 'temporarily_unavailable', 'server_error', 'redirect_uri_mismatch'];
  console.warn('[auth] Google callback failed', {
    name: ['TokenError', 'AuthorizationError', 'InternalOAuthError', 'UserInfoError', 'GooglePlusAPIError'].includes(error?.name) ? error.name : 'OtherError',
    status: Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599 ? error.status : undefined,
    code: codes.includes(error?.code) ? error.code : 'unknown',
  });
  res.redirect('/?auth=failed');
};
