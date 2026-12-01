const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'newpassword',
  'currentpassword',
  'confirmpassword',
  'token',
  'access_token',
  'accesstoken',
  'refreshtoken',
  'refresh_token',
  'secret',
  'twofactorsecret',
  'twofactorticket',
  'totpcode',
  'authorization',
  'cookie',
  'cookies',
  'x-admin-key',
  'apikey',
]);

/**
 * Recursively masks sensitive fields (passwords, tokens, secrets) before persisting request payloads.
 */
export function sanitizePayload(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return value.length > 2000 ? `${value.slice(0, 2000)}...[truncated]` : value;
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizePayload(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizePayload(val, depth + 1);
      }
    }
    return out;
  }

  return value;
}

/**
 * Extracts safe request headers (never storing Authorization or Cookie values).
 */
export function extractSafeHeaders(
  headers: Record<string, unknown> = {},
): Record<string, unknown> {
  const safeKeys = [
    'content-type',
    'content-length',
    'origin',
    'referer',
    'user-agent',
    'accept-language',
  ];
  const out: Record<string, unknown> = {};
  for (const key of safeKeys) {
    if (headers[key] !== undefined) {
      out[key] = headers[key];
    }
  }
  return out;
}
