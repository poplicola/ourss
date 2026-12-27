import crypto from 'crypto';
import { prisma } from '../config/database';
import { env } from '../config/env';

// Derive a fixed 32-byte key via SHA-256 with domain separation (safe for any UTF-8 secret)
const DERIVED_KEY = crypto
  .createHash('sha256')
  .update(`ourss-settings-v2:${process.env.SETTINGS_ENCRYPTION_KEY || env.JWT_SECRET}`)
  .digest();
// Legacy CBC key kept solely as a read fallback for values encrypted before v2
const LEGACY_KEY = Buffer.from(env.JWT_SECRET.substring(0, 32).padEnd(32, '0')).subarray(0, 32);

export function encryptSecret(text: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DERIVED_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v2:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(text: string): string {
  if (text.startsWith('v2:')) {
    const [, ivHex, tagHex, dataHex] = text.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', DERIVED_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  }
  // Legacy AES-256-CBC fallback
  const parts = text.split(':');
  const iv = Buffer.from(parts.shift()!, 'hex');
  const encryptedText = Buffer.from(parts.join(':'), 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', LEGACY_KEY, iv);
  const decrypted = Buffer.concat([decipher.update(encryptedText), decipher.final()]);
  return decrypted.toString('utf8');
}

function encrypt(text: string): string {
  return encryptSecret(text);
}

function decrypt(text: string): string {
  return decryptSecret(text);
}

// Setting keys
export const SETTINGS = {
  // AI Digest (OpenAI)
  DIGEST_ENABLED: 'digest_enabled',
  DIGEST_SCHEDULE: 'digest_schedule',
  // The community's own OpenAI key for digests. OPENAI_API_KEY in the environment wins if set.
  OPENAI_API_KEY: 'openai_api_key',

  // Email (Resend — optional external service, configured in Admin → Integrations or env)
  RESEND_API_KEY: 'resend_api_key',
  DEFAULT_FROM_EMAIL: 'default_from_email',
  DEFAULT_FROM_NAME: 'default_from_name',
  EMAIL_TABLE_DIGEST_ENABLED: 'email_table_digest_enabled',
  EMAIL_TABLE_DIGEST_SCHEDULE: 'email_table_digest_schedule',
  EMAIL_ONBOARDING_ENABLED: 'email_onboarding_enabled',
  EMAIL_ONBOARDING_ENABLED_AT: 'email_onboarding_enabled_at',
  EMAIL_ACTIVITY_NOTIFICATIONS_ENABLED: 'email_activity_notifications_enabled',

  // Host-curated starter feeds for WelcomeTour (standalone, no external service required)
  HOST_STARTER_FEEDS: 'host_starter_feeds',

  // Optional native deep linking (Universal Links / Android App Links / TestFlight beta)
  IOS_APP_TEAM_ID: 'ios_app_team_id',
  IOS_APP_BUNDLE_ID: 'ios_app_bundle_id',
  IOS_APP_STORE_ID: 'ios_app_store_id',
  TESTFLIGHT_PUBLIC_URL: 'testflight_public_url',
  ANDROID_APP_PACKAGE: 'android_app_package',
  ANDROID_SHA256_FINGERPRINTS: 'android_sha256_fingerprints',

  // Analytics (Umami)
  UMAMI_ENABLED: 'umami_enabled',
  UMAMI_WEBSITE_ID: 'umami_website_id',
  UMAMI_SCRIPT_URL: 'umami_script_url',
} as const;

export interface HostStarterFeed {
  url: string;
  title: string;
  note?: string;
}

export interface EmailFeatureFlags {
  tableDigestEnabled: boolean;
  tableDigestSchedule: string;
  onboardingEnabled: boolean;
  onboardingEnabledAt: string | null;
  activityNotificationsEnabled: boolean;
}

export interface DeepLinkConfig {
  configured: boolean;
  iosTeamId: string | null;
  iosBundleId: string;
  iosAppStoreId: string | null;
  iosTestflightUrl: string | null;
  androidPackage: string | null;
  androidFingerprints: string[];
}

// Sensitive keys that should be encrypted
const SENSITIVE_KEYS: string[] = [
  SETTINGS.RESEND_API_KEY,
  SETTINGS.OPENAI_API_KEY,
];

// Keys where an operator-supplied environment secret takes precedence over DB storage.
const ENV_PRECEDENCE_KEYS = new Set<string>([
  SETTINGS.OPENAI_API_KEY,
  SETTINGS.RESEND_API_KEY,
]);

export async function getSetting(key: string): Promise<string | null> {
  const envMapping: Record<string, string | undefined> = {
    [SETTINGS.DIGEST_ENABLED]: env.DIGEST_ENABLED?.toString(),
    [SETTINGS.DIGEST_SCHEDULE]: env.DIGEST_SCHEDULE,
    [SETTINGS.RESEND_API_KEY]: env.RESEND_API_KEY,
    [SETTINGS.OPENAI_API_KEY]: env.OPENAI_API_KEY,
    [SETTINGS.DEFAULT_FROM_EMAIL]: env.DEFAULT_FROM_EMAIL,
    [SETTINGS.DEFAULT_FROM_NAME]: env.DEFAULT_FROM_NAME,
    [SETTINGS.UMAMI_WEBSITE_ID]: env.UMAMI_WEBSITE_ID,
    [SETTINGS.UMAMI_SCRIPT_URL]: env.UMAMI_SCRIPT_URL,
    [SETTINGS.IOS_APP_TEAM_ID]: process.env.IOS_APP_TEAM_ID,
    [SETTINGS.IOS_APP_BUNDLE_ID]: process.env.IOS_APP_BUNDLE_ID,
    [SETTINGS.IOS_APP_STORE_ID]: process.env.IOS_APP_STORE_ID,
    [SETTINGS.TESTFLIGHT_PUBLIC_URL]: process.env.TESTFLIGHT_PUBLIC_URL,
    [SETTINGS.ANDROID_APP_PACKAGE]: process.env.ANDROID_APP_PACKAGE,
    [SETTINGS.ANDROID_SHA256_FINGERPRINTS]: process.env.ANDROID_SHA256_FINGERPRINTS,
  };

  const envValue = envMapping[key];
  if (ENV_PRECEDENCE_KEYS.has(key) && envValue !== undefined && envValue !== '') {
    return envValue;
  }

  // Admin-saved database settings override non-secret env defaults (e.g. From Email/Name, schedule).
  const setting = await prisma.setting.findUnique({
    where: { key },
  });

  if (setting && setting.value !== '') {
    if (setting.encrypted) {
      try {
        return decrypt(setting.value);
      } catch {
        return null;
      }
    }
    return setting.value;
  }

  if (envValue !== undefined && envValue !== '') {
    return envValue;
  }

  return null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const shouldEncrypt = SENSITIVE_KEYS.includes(key);
  const storedValue = shouldEncrypt ? encrypt(value) : value;

  await prisma.setting.upsert({
    where: { key },
    update: { value: storedValue, encrypted: shouldEncrypt },
    create: { key, value: storedValue, encrypted: shouldEncrypt },
  });
}

export async function deleteSetting(key: string): Promise<void> {
  await prisma.setting.delete({
    where: { key },
  }).catch(() => {}); // Ignore if not found
}

export async function getAllSettings(): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {};

  for (const key of Object.values(SETTINGS)) {
    result[key] = await getSetting(key);
  }

  return result;
}

// Helper to check if a feature is configured
/** True when a digest key is available, from the environment or saved by an admin. */
export async function isLlmConfigured(): Promise<boolean> {
  return Boolean(await getSetting(SETTINGS.OPENAI_API_KEY));
}

export async function isEmailConfigured(): Promise<boolean> {
  const key = await getSetting(SETTINGS.RESEND_API_KEY);
  return !!key && key.trim().startsWith('re_');
}

export async function isUmamiConfigured(): Promise<boolean> {
  const enabled = await getSetting(SETTINGS.UMAMI_ENABLED);
  const websiteId = await getSetting(SETTINGS.UMAMI_WEBSITE_ID);
  return enabled === 'true' && !!websiteId;
}

export interface PublicAnalyticsConfig {
  websiteId: string;
  scriptUrl: string;
}

/**
 * Safe public Umami snippet configuration for web browsers only (never loaded
 * inside native mobile shells). Returns null unless explicitly enabled with a
 * valid website ID and an https:// or same-origin relative script URL.
 */
export async function getPublicAnalyticsConfig(): Promise<PublicAnalyticsConfig | null> {
  const [enabled, rawWebsiteId, rawScriptUrl] = await Promise.all([
    getSetting(SETTINGS.UMAMI_ENABLED),
    getSetting(SETTINGS.UMAMI_WEBSITE_ID),
    getSetting(SETTINGS.UMAMI_SCRIPT_URL),
  ]);
  if (enabled !== 'true') return null;
  const websiteId = (rawWebsiteId || '').trim();
  const scriptUrl = (rawScriptUrl || '').trim();
  if (!websiteId || !/^[A-Za-z0-9_-]{8,128}$/.test(websiteId)) return null;
  if (!scriptUrl || /[\u0000-\u0020"'<>\\]/.test(scriptUrl)) return null;
  if (scriptUrl.startsWith('/') && !scriptUrl.startsWith('//')) {
    return { websiteId, scriptUrl };
  }
  try {
    const parsed = new URL(scriptUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return { websiteId, scriptUrl: parsed.toString() };
  } catch {
    return null;
  }
}

export async function getEmailFeatureFlags(): Promise<EmailFeatureFlags> {
  const [tableEnabled, tableSchedule, onboardingEnabled, onboardingEnabledAt, activityEnabled] =
    await Promise.all([
      getSetting(SETTINGS.EMAIL_TABLE_DIGEST_ENABLED),
      getSetting(SETTINGS.EMAIL_TABLE_DIGEST_SCHEDULE),
      getSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED),
      getSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED_AT),
      getSetting(SETTINGS.EMAIL_ACTIVITY_NOTIFICATIONS_ENABLED),
    ]);

  return {
    tableDigestEnabled: tableEnabled === 'true',
    tableDigestSchedule: (tableSchedule && tableSchedule.trim()) || '0 14 * * 0',
    onboardingEnabled: onboardingEnabled === 'true',
    onboardingEnabledAt: onboardingEnabledAt || null,
    activityNotificationsEnabled: activityEnabled === 'true',
  };
}

export async function getHostStarterFeeds(): Promise<HostStarterFeed[]> {
  const raw = await getSetting(SETTINGS.HOST_STARTER_FEEDS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: HostStarterFeed[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const url = typeof item.url === 'string' ? item.url.trim() : '';
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const note = typeof item.note === 'string' ? item.note.trim().slice(0, 180) : undefined;
      if (!/^https?:\/\//i.test(url) || !title) continue;
      const key = url.toLowerCase().replace(/\/+$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ url, title: title.slice(0, 120), ...(note ? { note } : {}) });
      if (out.length >= 12) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function setHostStarterFeeds(feeds: HostStarterFeed[]): Promise<HostStarterFeed[]> {
  const clean: HostStarterFeed[] = [];
  const seen = new Set<string>();
  for (const item of feeds) {
    const url = (item.url || '').trim();
    const title = (item.title || '').trim();
    const note = item.note ? item.note.trim().slice(0, 180) : undefined;
    if (!/^https?:\/\//i.test(url) || !title) continue;
    const key = url.toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ url, title: title.slice(0, 120), ...(note ? { note } : {}) });
    if (clean.length >= 12) break;
  }
  await setSetting(SETTINGS.HOST_STARTER_FEEDS, JSON.stringify(clean));
  return clean;
}

export function sanitizeTestflightUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== 'testflight.apple.com') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function getDeepLinkConfig(): Promise<DeepLinkConfig> {
  const [iosTeamId, iosBundleId, iosAppStoreId, iosTestflightRaw, androidPackage, androidRaw] = await Promise.all([
    getSetting(SETTINGS.IOS_APP_TEAM_ID),
    getSetting(SETTINGS.IOS_APP_BUNDLE_ID),
    getSetting(SETTINGS.IOS_APP_STORE_ID),
    getSetting(SETTINGS.TESTFLIGHT_PUBLIC_URL),
    getSetting(SETTINGS.ANDROID_APP_PACKAGE),
    getSetting(SETTINGS.ANDROID_SHA256_FINGERPRINTS),
  ]);
  const cleanTeam = iosTeamId?.trim() || null;
  const cleanBundle = iosBundleId?.trim() || 'co.fourfold.ourss';
  const cleanStoreId = iosAppStoreId?.trim() || null;
  const cleanTestflight = sanitizeTestflightUrl(iosTestflightRaw);
  const cleanPkg = androidPackage?.trim() || null;
  const fingerprints = (androidRaw || '')
    .split(/[\s,]+/)
    .map(s => s.trim())
    .filter(s => /^[A-Fa-f0-9:]{20,}$/.test(s));

  return {
    configured: Boolean(cleanTeam || cleanTestflight || (cleanPkg && fingerprints.length > 0)),
    iosTeamId: cleanTeam,
    iosBundleId: cleanBundle,
    iosAppStoreId: cleanStoreId,
    iosTestflightUrl: cleanTestflight,
    androidPackage: cleanPkg,
    androidFingerprints: fingerprints,
  };
}

// Get integration status for admin panel
export interface LlmIntegrationStatus {
  configured: boolean;
  provider: string;
  digestModel: string;
  recapModel: string;
  digestEnabled: boolean;
  digestSchedule: string | null;
}

export interface IntegrationStatus {
  llm: LlmIntegrationStatus;
  /** Same object as `llm`, kept so the existing admin UI (which reads `claude`) keeps working. */
  claude: LlmIntegrationStatus;
  email: {
    configured: boolean;
    fromEmail: string | null;
    fromName: string | null;
    tableDigestEnabled: boolean;
    tableDigestSchedule: string;
    onboardingEnabled: boolean;
    activityNotificationsEnabled: boolean;
  };
  deepLinks: DeepLinkConfig;
  analytics: {
    configured: boolean;
    websiteId: string | null;
    scriptUrl: string | null;
  };
}

export async function getIntegrationStatus(): Promise<IntegrationStatus> {
  const llm: LlmIntegrationStatus = {
    configured: await isLlmConfigured(),
    provider: 'openai',
    digestModel: env.LLM_DIGEST_MODEL,
    recapModel: env.LLM_RECAP_MODEL,
    digestEnabled: (await getSetting(SETTINGS.DIGEST_ENABLED)) === 'true',
    digestSchedule: await getSetting(SETTINGS.DIGEST_SCHEDULE),
  };
  const [emailConfigured, fromEmail, fromName, emailFlags, deepLinks] = await Promise.all([
    isEmailConfigured(),
    getSetting(SETTINGS.DEFAULT_FROM_EMAIL),
    getSetting(SETTINGS.DEFAULT_FROM_NAME),
    getEmailFeatureFlags(),
    getDeepLinkConfig(),
  ]);

  return {
    llm,
    claude: llm,
    email: {
      configured: emailConfigured,
      fromEmail,
      fromName,
      tableDigestEnabled: emailFlags.tableDigestEnabled,
      tableDigestSchedule: emailFlags.tableDigestSchedule,
      onboardingEnabled: emailFlags.onboardingEnabled,
      activityNotificationsEnabled: emailFlags.activityNotificationsEnabled,
    },
    deepLinks,
    analytics: {
      configured: await isUmamiConfigured(),
      websiteId: await getSetting(SETTINGS.UMAMI_WEBSITE_ID),
      scriptUrl: await getSetting(SETTINGS.UMAMI_SCRIPT_URL),
    },
  };
}
