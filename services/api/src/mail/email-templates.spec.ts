import { describe, expect, it } from 'vitest';
import { EMAIL_TEMPLATES, listTemplates, placeholdersOf, renderTemplate, TemplateRenderError, type EmailTemplateKey } from './email-templates';
import { resolveMailConfig } from './mail-config';
import { isTransientMailError } from './mail.service';
import { MailTemplates } from './templates';
import { LOGO_CID, withInlineLogo } from './email-logo';

const KEYS = Object.keys(EMAIL_TEMPLATES) as EmailTemplateKey[];

describe('email template registry', () => {
  it('has all expected templates', () => {
    expect(KEYS.sort()).toEqual(
      [
        'account_info_updated',
        'billing_address_updated',
        'forgot_password',
        'login_security_notification',
        'order_confirmation',
        'order_receipt',
        'password_reset_confirmation',
        'payment_failed',
        'payment_method_added',
        'payment_method_removed',
        'payment_successful',
        'plan_changed',
        'price_alert',
        'refund_confirmation',
        'resend_verification',
        'subscription_canceled',
        'subscription_expired',
        'subscription_past_due',
        'subscription_resumed',
        'system_announcement',
        'verify_email',
        'welcome',
      ].sort(),
    );
  });

  it.each(KEYS)('%s renders from its sample with header, footer, CTA and a plain-text part', (key) => {
    const def = EMAIL_TEMPLATES[key];
    const out = renderTemplate(key, def.sample);
    expect(out.version).toBeGreaterThanOrEqual(1);
    expect(out.subject).not.toMatch(/\{\{/);
    expect(out.html).not.toMatch(/\{\{/);
    expect(out.text).not.toMatch(/\{\{/);
    // Branded shell: wordmark header + footer line, inline CSS only.
    expect(out.html).toContain('StartOva');
    expect(out.html).toContain('Not investment advice');
    expect(out.html).not.toMatch(/<style|<link/i);
    expect(out.html).toContain('max-width:520px');
    if (def.cta) {
      expect(out.html).toContain('href="');
      expect(out.text).toContain(def.cta.label);
    }
    expect(out.text.length).toBeGreaterThan(40);
  });

  it('escapes user-supplied values in HTML but keeps them verbatim in text', () => {
    const out = renderTemplate('welcome', { FirstName: '<script>alert(1)</script>' });
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('&lt;script&gt;');
    expect(out.text).toContain('<script>alert(1)</script>');
  });

  it('refuses to render with a missing placeholder', () => {
    expect(() => renderTemplate('verify_email', { FirstName: 'A', Email: 'a@example.com' })).toThrow(TemplateRenderError);
  });

  it('refuses a non-http CTA URL', () => {
    expect(() =>
      renderTemplate('verify_email', { FirstName: 'A', Email: 'a@example.com', ExpiresInHours: '24', VerifyUrl: 'javascript:alert(1)' }),
    ).toThrow(/http/);
  });

  it('drops optional fact rows that have no value', () => {
    const out = renderTemplate('password_reset_confirmation', { Email: 'a@example.com', When: 'now' });
    expect(out.html).not.toContain('IP address');
    expect(out.text).not.toContain('IP address');
  });

  it('strips newlines from subjects (header injection)', () => {
    const out = renderTemplate('welcome', { FirstName: 'A\r\nBcc: x@example.com' });
    expect(out.subject).not.toMatch(/[\r\n]/);
  });

  it('lists placeholders without the global ones', () => {
    const verify = listTemplates().find((t) => t.key === 'verify_email')!;
    expect(verify.placeholders).toEqual(expect.arrayContaining(['FirstName', 'Email', 'VerifyUrl', 'ExpiresInHours']));
    expect(verify.placeholders).not.toContain('AppName');
    expect(placeholdersOf(EMAIL_TEMPLATES.welcome)).toContain('AppName');
  });

  it('samples use example.com only', () => {
    for (const key of KEYS) {
      for (const value of Object.values(EMAIL_TEMPLATES[key].sample)) {
        // A sentence may end right after an address, so the trailing period is not part of it.
        const emails = (value.match(/[\w.+-]+@[\w.-]+/g) ?? []).map((e) => e.replace(/\.$/, ''));
        for (const e of emails) expect(e, `${key}: ${e}`).toMatch(/@example\.com$/);
      }
    }
  });
});

/** What a reader sees: the text between the tags, and a picture's alt text in its place. */
const words = (html: string) =>
  html
    .split('<')
    .map((piece) => (piece.startsWith('img ') ? (piece.split('alt="')[1]?.split('"')[0] ?? '') : '') + piece.slice(piece.indexOf('>') + 1))
    .join('');

describe('the StartOva look, on every email', () => {
  const when = '16 Nov 2026, 10:05 UTC';
  const payment = { email: 'asha@example.com', itemLabel: 'StartOva Intelligence (30 days)', amountLabel: '$53.29', when };
  const everyEmail: Array<[string, { subject: string; text: string; html: string }]> = [
    ...KEYS.map((key): [string, { subject: string; text: string; html: string }] => [key, renderTemplate(key, EMAIL_TEMPLATES[key].sample)]),
    ['otpCode', MailTemplates.otpCode({ code: '123456', purpose: 'login', minutes: 10 })],
    ['loginAlert', MailTemplates.loginAlert({ email: 'asha@example.com', method: 'password', when })],
    ['passwordChanged', MailTemplates.passwordChanged({ email: 'asha@example.com', when })],
    ['eodSummary', MailTemplates.eodSummary({ email: 'asha@example.com', dateLabel: '16 Nov 2026', currency: '₹', portfolioValue: 100000, dayPnl: 250, orders: [] })],
    ['paymentProcessing', MailTemplates.paymentProcessing(payment)],
    ['paymentReceipt', MailTemplates.paymentReceipt({ ...payment, paymentId: 'pay_sample' })],
    ['paymentFailed', MailTemplates.paymentFailed(payment)],
  ];

  it('checks every builder there is', () => {
    expect(everyEmail).toHaveLength(KEYS.length + Object.keys(MailTemplates).length);
  });

  it.each(everyEmail)('%s carries the S logo and only the name StartOva', (_name, out) => {
    const seen = words(out.html);
    expect(out.html.split(`src="cid:${LOGO_CID}"`)).toHaveLength(2);
    // With pictures off, the logo's alt text still completes the name.
    expect(seen).toContain('StartOva');
    for (const part of [out.subject, out.text, seen]) expect(part).not.toMatch(/·\s*Setup|StartOva\s+Setup/i);
  });

  it.each(everyEmail)('%s uses the brand purple and blue, not teal', (_name, out) => {
    expect(out.html).not.toMatch(/#0f9e8e/i);
    expect(out.html).toMatch(/#7c3aed/i);
    expect(out.html).toMatch(/#0284c7/i);
  });

  it('gives the button the logo gradient over a solid purple, for clients without gradients', () => {
    const { html } = renderTemplate('payment_successful', EMAIL_TEMPLATES.payment_successful.sample);
    expect(html).toMatch(/bgcolor="#7c3aed" style="[^"]*background-color:#7c3aed;background-image:linear-gradient\(135deg,#7c3aed,#0284c7\)/);
  });

  it('keeps gain and loss in the market colours, not the brand colour', () => {
    const day = (dayPnl: number) =>
      MailTemplates.eodSummary({ email: 'asha@example.com', dateLabel: '16 Nov 2026', currency: '₹', portfolioValue: 100000, dayPnl, orders: [] }).html;
    expect(day(250)).toMatch(/color:#067a67;[^>]*>\+₹250</);
    expect(day(-250)).toMatch(/color:#c0392b;[^>]*>₹-250</);
  });

  it('puts the logo inside the page for a preview, where there is no attachment', () => {
    const { html } = renderTemplate('welcome', EMAIL_TEMPLATES.welcome.sample);
    const preview = withInlineLogo(html);
    expect(preview).not.toContain('cid:');
    expect(preview).toMatch(/<img src="data:image\/png;base64,iVBOR/);
  });
});

describe('mail provider config', () => {
  it('prefers EMAIL_* keys and builds From from address + name', () => {
    const cfg = resolveMailConfig({
      EMAIL_PROVIDER: 'smtp',
      EMAIL_HOST: 'smtp.example.com',
      EMAIL_PORT: '465',
      EMAIL_USERNAME: 'u',
      EMAIL_PASSWORD: 'p',
      EMAIL_FROM_ADDRESS: 'no-reply@example.com',
      EMAIL_FROM_NAME: 'StartOva',
      SMTP_HOST: 'legacy.example.com',
    });
    expect(cfg.provider).toBe('smtp');
    expect(cfg.smtp).toEqual({ host: 'smtp.example.com', port: 465, user: 'u', pass: 'p' });
    expect(cfg.from).toBe('StartOva <no-reply@example.com>');
  });

  it('falls back to the legacy SMTP_* and MAIL_FROM keys', () => {
    const cfg = resolveMailConfig({ SMTP_HOST: 'h.example.com', SMTP_USER: 'u', SMTP_PASS: 'p', MAIL_FROM: 'X <x@example.com>' });
    expect(cfg.provider).toBe('smtp');
    expect(cfg.from).toBe('X <x@example.com>');
  });

  it('falls back to console, with a warning, when the requested provider is incomplete', () => {
    const cfg = resolveMailConfig({ EMAIL_PROVIDER: 'smtp', EMAIL_HOST: 'h.example.com' });
    expect(cfg.provider).toBe('console');
    expect(cfg.warning).toMatch(/incomplete/);
  });

  it('keeps SendGrid winning when only its key is present', () => {
    expect(resolveMailConfig({ SENDGRID_API_KEY: 'SG.x', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p' }).provider).toBe('sendgrid');
  });
});

describe('transient mail errors', () => {
  it('retries network errors, SMTP 4xx and HTTP 429/5xx only', () => {
    expect(isTransientMailError({ code: 'ETIMEDOUT' })).toBe(true);
    expect(isTransientMailError({ responseCode: 421 })).toBe(true);
    expect(isTransientMailError({ status: 429 })).toBe(true);
    expect(isTransientMailError({ status: 503 })).toBe(true);
    expect(isTransientMailError({ responseCode: 550 })).toBe(false);
    expect(isTransientMailError({ status: 401 })).toBe(false);
    expect(isTransientMailError(new Error('bad address'))).toBe(false);
  });
});
