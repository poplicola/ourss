/**
 * Shared Field-Lab Modernism email shell & unsubscribe token helpers.
 * Used by transactional, Table digest, and lifecycle emails so every message
 * shares consistent paper/ink typography, dark-mode support, and safe URLs.
 */

import crypto from 'crypto';
import { env } from '../config/env';

export type UnsubscribeCategory = 'digests' | 'activity' | 'onboarding' | 'all';

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeEmailHref(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

const UNSUB_SECRET = crypto
  .createHash('sha256')
  .update(`ourss-email-unsub-v1:${env.JWT_SECRET}`)
  .digest();

export function createEmailUnsubscribeToken(userId: string, category: UnsubscribeCategory): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, c: category })).toString('base64url');
  const sig = crypto.createHmac('sha256', UNSUB_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyEmailUnsubscribeToken(token: string): { userId: string; category: UnsubscribeCategory } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', UNSUB_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (
      typeof parsed?.u === 'string' &&
      ['digests', 'activity', 'onboarding', 'all'].includes(parsed?.c)
    ) {
      return { userId: parsed.u, category: parsed.c as UnsubscribeCategory };
    }
  } catch {
    // malformed
  }
  return null;
}

export function buildUnsubscribeUrl(baseUrl: string, userId: string, category: UnsubscribeCategory): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const token = createEmailUnsubscribeToken(userId, category);
  return `${cleanBase}/api/account/email-unsubscribe?token=${encodeURIComponent(token)}`;
}

export interface EmailFrameOptions {
  instanceName: string;
  baseUrl: string;
  kicker?: string;
  preheader?: string;
  bodyHtml: string;
  unsubscribeUrl?: string;
  unsubscribeLabel?: string;
  footerNote?: string;
}

/**
 * Renders a calm, editorial Field-Lab Modernism HTML email:
 * warm paper (#FAFAF7), crisp ink (#0B0B0F), hairline rules, monospace kickers,
 * zero rounded SaaS fluff, responsive mobile layout, and dark-mode aware.
 */
export function renderEmailFrame(opts: EmailFrameOptions): string {
  const instanceName = (opts.instanceName?.trim() || 'ourss').replace(/\bourss\b/gi, 'ourss');
  const wordmark = instanceName === 'ourss' ? 'ou<em>r</em>ss' : escapeEmailHtml(instanceName);
  const baseUrl = (opts.baseUrl || env.BASE_URL).replace(/\/+$/, '');
  const safeBase = (safeEmailHref(baseUrl) || 'http://localhost:3000').replace(/\/+$/, '');
  const safeUnsub = opts.unsubscribeUrl ? safeEmailHref(opts.unsubscribeUrl) : null;
  const unsubLabel = opts.unsubscribeLabel || 'Turn off these emails';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${escapeEmailHtml(instanceName)}</title>
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body {
      margin: 0;
      padding: 0;
      background-color: #F0F0EB;
      color: #0B0B0F;
      font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Helvetica, Arial, sans-serif;
      font-size: 16px;
      line-height: 1.62;
      -webkit-font-smoothing: antialiased;
    }
    .outer { width: 100%; background-color: #F0F0EB; padding: 28px 12px; box-sizing: border-box; }
    .sheet {
      max-width: 600px;
      overflow-wrap: anywhere;
      margin: 0 auto;
      background-color: #FAFAF7;
    }
    .masthead {
      margin: 0 32px;
      padding: 22px 0 16px;
      border-bottom: 1px solid #D9D9D3;
    }
    .wordmark {
      font-family: -apple-system, BlinkMacSystemFont, 'Inter', Helvetica, Arial, sans-serif;
      font-size: 19px;
      line-height: 1.2;
      font-weight: 800;
      letter-spacing: -0.03em;
      color: #0B0B0F;
      text-decoration: none;
    }
    .wordmark em { font-family: Georgia, serif; color: #0A6654; font-size: 1.14em; }
    .masthead td + td { padding-left: 16px; line-height: 1.2; }
    .kicker {
      font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
      font-size: 11px;
      line-height: 1.4;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #4A4D56;
    }
    .body-wrap { padding: 28px 32px 32px; }
    .letter-intro { max-width: 30em; text-wrap: pretty; }
    .body-wrap h1 {
      margin: 0 0 12px 0;
      font-size: 30px;
      font-weight: 800;
      letter-spacing: -0.025em;
      line-height: 1.15;
      color: #0B0B0F;
    }
    .body-wrap h2 {
      margin: 28px 0 0;
      font-size: 19px;
      font-weight: 700;
      letter-spacing: -0.015em;
      line-height: 1.25;
      color: #0B0B0F;
    }
    .body-wrap p { margin: 0 0 16px 0; color: #3A3A40; }
    .body-wrap a { color: #1D4ED8; text-decoration: underline; text-underline-offset: 2px; }
    .body-wrap a.btn-ink {
      display: inline-block;
      padding: 12px 20px;
      background-color: #0B0B0F;
      color: #FAFAF7 !important;
      text-decoration: none !important;
      font-size: 15px;
      line-height: 1.4;
      font-weight: 700;
      border: 1px solid #0B0B0F;
    }
    .story-item { padding: 20px 0; border-bottom: 1px solid #D9D9D3; color: #0B0B0F; }
    .story-meta { font-size: 14px; line-height: 1.45; color: #0A6654; }
    .body-wrap .story-title { margin: 5px 0 0; font-size: 19px; line-height: 1.32; letter-spacing: -0.015em; color: #0B0B0F; text-wrap: balance; }
    .lead-story .story-item { padding: 8px 0 0; border: 0; }
    .lead-story .story-title { font-size: 22px; line-height: 1.28; }
    .story-list .story-item:last-child { padding-bottom: 0; border-bottom: 0; }
    .body-wrap .story-title a { color: #0B0B0F; text-decoration-color: #D9D9D3; text-underline-offset: 4px; }
    .body-wrap a.story-link { display: inline-block; margin-top: 12px; font-size: 14px; font-weight: 600; color: #1D4ED8; }
    .rule-box { margin: 22px 0; padding: 12px 0; border-top: 1px solid #D9D9D3; border-bottom: 1px solid #D9D9D3; color: #3A3A40; }
    .step { padding: 5px 0 5px 34px; line-height: 1.45; }
    .step-num { display: inline-block; width: 34px; margin-left: -34px; font: bold 13px Menlo, Consolas, monospace; color: #0A6654; }
    .muted-note { font-size: 14px; color: #4A4D56; }
    .passage-quote {
      margin: 16px 0;
      border-left: 2px solid #0A6654;
      padding-left: 16px;
      font: italic 18px/1.5 Georgia, serif;
      color: #3A3A40;
    }
    .story-quote { margin: 10px 0 0; color: #3A3A40; white-space: pre-line; text-wrap: pretty; }
    .quote-note {
      margin: 12px 0 14px 0;
      padding: 10px 14px;
      background-color: #F0F0EB;
      border-left: 2px solid #0B0B0F;
      color: #3A3A40;
      font-size: 15px;
      line-height: 1.55;
    }
    .footer {
      padding: 18px 32px 20px;
      border-top: 1px solid #D9D9D3;
      background-color: #F0F0EB;
      font-size: 12px;
      line-height: 1.6;
      color: #4A4D56;
    }
    .footer a { color: #3A3A40; text-decoration: underline; text-underline-offset: 3px; display: inline-block; padding: 4px 0; }
    .preheader { display: none !important; max-height: 0; overflow: hidden; opacity: 0; mso-hide: all; }
    @media only screen and (max-width: 600px) {
      .outer { padding: 0 !important; }
      .masthead { margin: 0 18px !important; }
      .body-wrap, .footer { padding-left: 18px !important; padding-right: 18px !important; }
      .body-wrap h1 { font-size: 25px !important; }
    }
    @media (prefers-color-scheme: dark) {
      body, .outer { background-color: #181A1F !important; color: #EFEFE9 !important; }
      .sheet { background-color: #111215 !important; border-color: #41444D !important; }
      .masthead { border-bottom-color: #41444D !important; }
      .wordmark, .body-wrap h1, .body-wrap h2 { color: #EFEFE9 !important; }
      .body-wrap p { color: #D4D7E0 !important; }
      .kicker, .muted-note, .body-wrap div[style*="#4A4D56"] { color: #B7BDCA !important; }
      .wordmark em, .story-meta, .step-num { color: #67D9C2 !important; }
      .story-item, .story-title, .body-wrap .story-title a { color: #EFEFE9 !important; border-color: #41444D !important; text-decoration-color: #686D79 !important; }
      .story-quote, .rule-box { color: #D4D7E0 !important; border-color: #41444D !important; }
      .passage-quote { color: #D4D7E0 !important; border-color: #67D9C2 !important; }
      .body-wrap a, .body-wrap a.story-link { color: #7AA2FF !important; }
      .body-wrap a.btn-ink { background-color: #EFEFE9 !important; color: #111215 !important; border-color: #EFEFE9 !important; }
      .quote-note { background-color: #181A1F !important; border-left-color: #EFEFE9 !important; color: #D4D7E0 !important; }
      .footer { background-color: #181A1F !important; border-top-color: #41444D !important; color: #A8AEBC !important; }
      .footer a { color: #D4D7E0 !important; }
    }
  </style>
</head>
<body>
  ${opts.preheader ? `<div class="preheader">${escapeEmailHtml(opts.preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>` : ''}
  <div class="outer">
    <div class="sheet">
      <div class="masthead">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td align="left" valign="middle">
              <a href="${escapeEmailHtml(safeBase)}" class="wordmark">${wordmark}</a>
            </td>
            ${opts.kicker ? `<td align="right" valign="middle"><span class="kicker">${escapeEmailHtml(opts.kicker)}</span></td>` : ''}
          </tr>
        </table>
      </div>
      <div class="body-wrap">
        ${opts.bodyHtml}
      </div>
      <div class="footer">
        ${opts.footerNote ? `<div style="margin-bottom: 8px;">${escapeEmailHtml(opts.footerNote)}</div>` : ''}
        <div>
          <a href="${escapeEmailHtml(safeBase)}/settings">Email preferences</a>
          ${safeUnsub ? ` &middot; <a href="${escapeEmailHtml(safeUnsub)}">${escapeEmailHtml(unsubLabel)}</a>` : ''}
        </div>
        ${instanceName === 'ourss' ? '' : `<div style="margin-top: 8px;">${escapeEmailHtml(instanceName)} uses ourss for shared reading.</div>`}
      </div>
    </div>
  </div>
</body>
</html>`.trim();
}
