/**
 * Mastodon Service
 *
 * Handles Mastodon OAuth flow and posting statuses.
 * Supports dynamic app registration for any Mastodon-compatible instance.
 */

import { env } from '../config/env';
import { safeFetch } from '../utils/safeFetch';
import { decryptSecret } from './settingsService';

const MASTODON_HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const MASTODON_TIMEOUT_MS = 10_000;

export function normalizeMastodonInstance(raw: string): string | null {
  const cleaned = raw.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  if (!MASTODON_HOSTNAME_RE.test(cleaned)) return null;
  return cleaned;
}

function unwrapToken(token: string): string {
  return token.startsWith('v2:') ? decryptSecret(token) : token;
}

export interface MastodonApp {
  client_id: string;
  client_secret: string;
}

export interface MastodonToken {
  access_token: string;
  token_type: string;
  scope: string;
  created_at: number;
}

/**
 * Register OuRSS as an app on a Mastodon instance
 * This is done once per instance when a user connects
 */
export async function registerApp(instance: string): Promise<MastodonApp> {
  const host = normalizeMastodonInstance(instance);
  if (!host) throw new Error('Invalid Mastodon instance hostname');
  const response = await safeFetch(`https://${host}/api/v1/apps`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_name: env.INSTANCE_NAME || 'OuRSS',
      redirect_uris: `${env.BASE_URL}/api/mastodon/callback`,
      scopes: 'write:statuses read:accounts',
      website: env.BASE_URL,
    }),
    timeoutMs: MASTODON_TIMEOUT_MS,
    maxBytes: 256 * 1024,
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to register app on ${host}: ${error}`);
  }

  return JSON.parse(await response.text());
}

/**
 * Get the OAuth authorization URL for a user to authorize OuRSS
 */
export function getAuthorizationUrl(instance: string, clientId: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${env.BASE_URL}/api/mastodon/callback`,
    response_type: 'code',
    scope: 'write:statuses read:accounts',
    state,
  });

  return `https://${instance}/oauth/authorize?${params.toString()}`;
}

/**
 * Exchange authorization code for access token
 */
export async function exchangeCodeForToken(
  instance: string,
  clientId: string,
  clientSecret: string,
  code: string
): Promise<MastodonToken> {
  const host = normalizeMastodonInstance(instance);
  if (!host) throw new Error('Invalid Mastodon instance hostname');
  const response = await safeFetch(`https://${host}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${env.BASE_URL}/api/mastodon/callback`,
      grant_type: 'authorization_code',
      code,
    }),
    timeoutMs: MASTODON_TIMEOUT_MS,
    maxBytes: 256 * 1024,
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to exchange code for token: ${error}`);
  }

  return JSON.parse(await response.text());
}

/**
 * Revoke an access token (when user disconnects)
 */
export async function revokeToken(
  instance: string,
  clientId: string,
  clientSecret: string,
  token: string
): Promise<void> {
  try {
    const host = normalizeMastodonInstance(instance);
    if (!host) return;
    await safeFetch(`https://${host}/oauth/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        token: unwrapToken(token),
      }),
      timeoutMs: MASTODON_TIMEOUT_MS,
      maxBytes: 64 * 1024,
    });
  } catch (error) {
    // Silently fail - the token will expire eventually
    console.error('Failed to revoke Mastodon token:', error);
  }
}

/**
 * Verify an access token is still valid
 */
export async function verifyCredentials(
  instance: string,
  accessToken: string
): Promise<{ id: string; username: string; acct: string } | null> {
  try {
    const host = normalizeMastodonInstance(instance);
    if (!host) return null;
    const response = await safeFetch(`https://${host}/api/v1/accounts/verify_credentials`, {
      headers: {
        'Authorization': `Bearer ${unwrapToken(accessToken)}`,
      },
      allowAuthorization: true,
      timeoutMs: MASTODON_TIMEOUT_MS,
      maxBytes: 256 * 1024,
    });

    if (!response.ok) {
      return null;
    }

    return JSON.parse(await response.text());
  } catch {
    return null;
  }
}

/**
 * Post a status to Mastodon
 */
export async function postStatus(
  instance: string,
  accessToken: string,
  status: string,
  options?: {
    visibility?: 'public' | 'unlisted' | 'private' | 'direct';
    spoilerText?: string;
  }
): Promise<{ id: string; url: string }> {
  const host = normalizeMastodonInstance(instance);
  if (!host) throw new Error('Invalid Mastodon instance hostname');
  const response = await safeFetch(`https://${host}/api/v1/statuses`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${unwrapToken(accessToken)}`,
      'Content-Type': 'application/json',
    },
    allowAuthorization: true,
    body: JSON.stringify({
      status,
      visibility: options?.visibility || 'public',
      spoiler_text: options?.spoilerText,
    }),
    timeoutMs: MASTODON_TIMEOUT_MS,
    maxBytes: 256 * 1024,
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to post status: ${error}`);
  }

  return JSON.parse(await response.text());
}

/**
 * Format and post a share to Mastodon
 * This is the main function called when auto-posting shares
 */
export async function postShareToMastodon(
  user: { mastodonInstance: string; mastodonAccessToken: string },
  article: { title: string; url: string },
  note?: string | null
): Promise<{ id: string; url: string } | null> {
  if (!user.mastodonInstance || !user.mastodonAccessToken) {
    return null;
  }

  // Format the status
  let status: string;
  if (note) {
    status = `${note}\n\n${article.title}\n${article.url}`;
  } else {
    status = `${article.title}\n${article.url}`;
  }

  // Mastodon has a 500 character limit
  if (status.length > 500) {
    // Truncate the note if needed
    const urlPart = `\n\n${article.title}\n${article.url}`;
    const maxNoteLength = 500 - urlPart.length - 3; // -3 for "..."
    if (note && maxNoteLength > 0) {
      status = `${note.substring(0, maxNoteLength)}...${urlPart}`;
    } else {
      // Just title and URL
      status = `${article.title}\n${article.url}`;
    }
  }

  try {
    return await postStatus(user.mastodonInstance, user.mastodonAccessToken, status);
  } catch (error) {
    console.error('Failed to post share to Mastodon:', error);
    return null;
  }
}

/**
 * Validate that an instance is a valid Mastodon-compatible server
 */
export async function validateInstance(instance: string): Promise<boolean> {
  try {
    const cleanInstance = normalizeMastodonInstance(instance);
    if (!cleanInstance) return false;

    const response = await safeFetch(`https://${cleanInstance}/api/v1/instance`, {
      headers: {
        'Accept': 'application/json',
      },
      timeoutMs: MASTODON_TIMEOUT_MS,
      maxBytes: 512 * 1024,
    });

    if (!response.ok) {
      return false;
    }

    const data = JSON.parse(await response.text());
    // Check for common Mastodon API fields
    return !!(data.uri || data.domain);
  } catch {
    return false;
  }
}
