/**
 * Email Service
 *
 * Handles optional outbound email delivery via Resend.
 * Reads configuration dynamically from settingsService (env var takes precedence,
 * Admin → Integrations encrypted DB settings work immediately without restart).
 * When unconfigured, all email helpers safely no-op so self-hosted instances
 * never require an external mail service.
 */

import { Resend } from 'resend';
import sanitizeHtml from 'sanitize-html';
import { env } from '../config/env';
import { prisma } from '../config/database';
import { getSetting, isEmailConfigured, SETTINGS } from './settingsService';
import { escapeEmailHtml, renderEmailFrame, safeEmailHref } from './emailLayout';

// Cache Resend client per API key so updating the key in Admin Panel applies immediately.
let cachedApiKey: string | null = null;
let cachedResend: Resend | null = null;

async function getResendClient(): Promise<Resend | null> {
  const key = (await getSetting(SETTINGS.RESEND_API_KEY))?.trim() || null;
  if (!key) {
    cachedApiKey = null;
    cachedResend = null;
    return null;
  }
  if (key !== cachedApiKey || !cachedResend) {
    cachedApiKey = key;
    cachedResend = new Resend(key);
  }
  return cachedResend;
}

/** Async truth check: true if Resend key is configured via env OR Admin Panel settings. */
export async function isEmailReady(): Promise<boolean> {
  return isEmailConfigured();
}

/** Synchronous hint (env-only); prefer `await isEmailReady()` for DB-backed settings. */
export function emailConfigured(): boolean {
  return Boolean(env.RESEND_API_KEY || cachedResend);
}

export async function getInstanceBranding(): Promise<{ instanceName: string; baseUrl: string }> {
  const instance = await prisma.instance.findFirst({ select: { name: true } }).catch(() => null);
  return {
    instanceName: instance?.name || env.INSTANCE_NAME || 'ourss',
    baseUrl: (env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  };
}

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

/**
 * Send an email via Resend. Returns false cleanly when Resend is not configured.
 */
export async function sendEmail(options: EmailOptions): Promise<boolean> {
  const client = await getResendClient();
  if (!client) {
    return false;
  }

  const [fromEmailSetting, fromNameSetting] = await Promise.all([
    getSetting(SETTINGS.DEFAULT_FROM_EMAIL),
    getSetting(SETTINGS.DEFAULT_FROM_NAME),
  ]);
  const fromEmail = (fromEmailSetting || env.DEFAULT_FROM_EMAIL || 'digest@localhost').trim();
  const fromName = (fromNameSetting || env.DEFAULT_FROM_NAME || 'ourss').trim();
  const from = options.from || `${fromName} <${fromEmail}>`;

  try {
    const result = await client.emails.send({
      from,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
      replyTo: options.replyTo,
      ...(options.headers ? { headers: options.headers } : {}),
    });

    if (result.error) {
      console.error('Resend API error:', result.error);
      return false;
    }

    console.log(`Email sent to ${options.to}: ${result.data?.id}`);
    return true;
  } catch (error) {
    console.error('Failed to send email:', error);
    return false;
  }
}

function digestContentToHtml(content: string): string {
  let html = sanitizeHtml(content, {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'strong', 'em', 'b', 'i', 'a', 'ul', 'ol', 'li', 'blockquote', 'div', 'span', 'hr'],
    allowedAttributes: {
      a: ['href'],
      div: ['class'],
      span: ['class'],
      p: ['class'],
    },
    allowedSchemes: ['http', 'https'],
  });

  html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
  html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
  html = html.replace(/^# (.*$)/gim, '<h2>$1</h2>');
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, text, url) => {
    const safe = safeEmailHref(url.trim());
    return safe ? `<a href="${escapeEmailHtml(safe)}">${text}</a>` : text;
  });

  html = html.replace(/\n\n/g, '</p><p>');
  html = html.replace(/\n/g, '<br>');
  if (!html.startsWith('<')) {
    html = `<p>${html}</p>`;
  }

  return sanitizeHtml(html, {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'strong', 'em', 'b', 'i', 'a', 'ul', 'ol', 'li', 'blockquote', 'div', 'span', 'hr'],
    allowedAttributes: {
      a: ['href'],
      div: ['class'],
      span: ['class'],
      p: ['class'],
    },
    allowedSchemes: ['http', 'https'],
  });
}

/**
 * Send weekly AI digest email (legacy personal/instance AI digest path — fixed route to /digest).
 */
export async function sendDigestEmail(
  to: string,
  username: string,
  digestSummary: string,
  digestContent: string,
  _digestId: string
): Promise<boolean> {
  const { instanceName, baseUrl } = await getInstanceBranding();
  const viewUrl = `${baseUrl}/digest`;
  const html = digestContentToHtml(digestContent);

  const bodyHtml = `
    <div class="kicker" style="margin-bottom: 8px;">Weekly reading digest</div>
    <h1>Your week on ${escapeEmailHtml(instanceName)}</h1>
    <p>Hi <strong>${escapeEmailHtml(username)}</strong>,</p>
    ${html}
    <p style="margin-top: 28px;">
      <a href="${escapeEmailHtml(viewUrl)}" class="btn-ink">Open digest in ourss &rarr;</a>
    </p>
  `;

  const emailHtml = renderEmailFrame({
    instanceName,
    baseUrl,
    kicker: 'Weekly digest',
    preheader: digestSummary,
    bodyHtml,
  });

  const text = [
    `Hi ${username},`,
    '',
    digestContent,
    '',
    `Open digest: ${viewUrl}`,
    `Manage email preferences: ${baseUrl}/settings`,
  ].join('\n');

  return sendEmail({
    to,
    subject: `Your weekly digest · ${instanceName}`,
    html: emailHtml,
    text,
  });
}

/**
 * Send password reset email
 */
export async function sendPasswordResetEmail(
  to: string,
  username: string,
  resetToken: string
): Promise<boolean> {
  const { instanceName, baseUrl } = await getInstanceBranding();
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;

  const bodyHtml = `
    <div class="kicker" style="margin-bottom: 8px;">Account access</div>
    <h1>Reset your password</h1>
    <p>Hi <strong>${escapeEmailHtml(username)}</strong>, you asked to reset your password for ${escapeEmailHtml(instanceName)}.</p>
    <p style="margin: 24px 0;">
      <a href="${escapeEmailHtml(resetUrl)}" class="btn-ink">Reset password &rarr;</a>
    </p>
    <p style="font-size: 14px; color: #4A4D56;">
      This link expires in 24 hours. If you didn&rsquo;t ask for this, you can safely ignore this email.
    </p>
    <p style="font-size: 13px; color: #4A4D56; word-break: break-all;">
      ${escapeEmailHtml(resetUrl)}
    </p>
  `;

  const emailHtml = renderEmailFrame({
    instanceName,
    baseUrl,
    kicker: 'Password reset',
    preheader: `Reset your ${instanceName} password`,
    bodyHtml,
  });

  const text = `Hi ${username},\n\nReset your password for ${instanceName}:\n${resetUrl}\n\nThis link expires in 24 hours. If you didn't ask for this, ignore this message.`;

  return sendEmail({
    to,
    subject: `Reset your password · ${instanceName}`,
    html: emailHtml,
    text,
  });
}

/**
 * Test email delivery (for admin testing in Admin → Integrations)
 */
export async function sendTestEmail(to: string): Promise<boolean> {
  const { instanceName, baseUrl } = await getInstanceBranding();
  const fromEmail = (await getSetting(SETTINGS.DEFAULT_FROM_EMAIL)) || env.DEFAULT_FROM_EMAIL || 'not configured';

  const bodyHtml = `
    <div class="kicker" style="margin-bottom: 8px;">Email check</div>
    <h1>Mail delivery is connected.</h1>
    <p>This test message came from <strong>${escapeEmailHtml(instanceName)}</strong> via Resend.</p>
    <div class="quote-note">
      <strong>From:</strong> ${escapeEmailHtml(fromEmail)}<br>
      <strong>Instance:</strong> ${escapeEmailHtml(instanceName)}<br>
      <strong>URL:</strong> ${escapeEmailHtml(baseUrl)}
    </div>
    <p style="font-size: 14px; color: #4A4D56;">
      You can now enable or disable the weekly Table email, 3-step onboarding series, and mention/reply emails independently under Admin &rarr; Integrations.
    </p>
  `;

  const emailHtml = renderEmailFrame({
    instanceName,
    baseUrl,
    kicker: 'Test delivery',
    preheader: `${instanceName} email delivery is working`,
    bodyHtml,
  });

  const text = `Mail delivery is connected on ${instanceName}.\n\nFrom: ${fromEmail}\nURL: ${baseUrl}`;

  return sendEmail({
    to,
    subject: `Test email · ${instanceName}`,
    html: emailHtml,
    text,
  });
}
