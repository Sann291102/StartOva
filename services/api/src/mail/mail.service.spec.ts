import { createServer, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOGO_CID } from './email-logo';
import { MailService, parseMailFrom } from './mail.service';

/**
 * The mailer's provider selection and, more importantly, its disclosure
 * contract.
 *
 * `preview` is the single signal that says "this message was never handed to a
 * provider", and `OtpService` discloses a live credential in an HTTP response
 * on the strength of it. So the tests that matter here are not "does SendGrid
 * get called" but "is `preview` ever set when a provider was involved" — the
 * property that, when it was assumed rather than tested, let a provider outage
 * turn `POST /auth/otp/request` into an OTP oracle.
 */

const MAIL_ENV = [
  'SENDGRID_API_KEY', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM',
  'EMAIL_PROVIDER', 'EMAIL_HOST', 'EMAIL_PORT', 'EMAIL_USERNAME', 'EMAIL_PASSWORD', 'EMAIL_FROM_ADDRESS', 'EMAIL_FROM_NAME',
] as const;

describe('MailService', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of MAIL_ENV) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of MAIL_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    vi.unstubAllGlobals();
  });

  describe('console mode — no provider configured', () => {
    it('does not deliver, and returns the body as preview', async () => {
      const res = await new MailService().send('u@example.com', 'Subject', 'code 123456');
      expect(res.delivered).toBe(false);
      expect(res.preview).toBe('code 123456');
    });

    it('makes no network call', async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      await new MailService().send('u@example.com', 'Subject', 'body');
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('sendgrid mode', () => {
    beforeEach(() => {
      process.env.SENDGRID_API_KEY = 'SG.test-key';
      process.env.MAIL_FROM = 'StartOva <admin@startova.example>';
    });

    it('POSTs to the v3 API with a bearer key and the parsed sender', async () => {
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 202, text: async () => '' });
      vi.stubGlobal('fetch', fetchSpy);

      const res = await new MailService().send('u@example.com', 'Your code', 'code 123456', '<p>123456</p>');

      expect(res.delivered).toBe(true);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe('https://api.sendgrid.com/v3/mail/send');
      expect(init.headers.Authorization).toBe('Bearer SG.test-key');

      const body = JSON.parse(init.body);
      expect(body.personalizations).toEqual([{ to: [{ email: 'u@example.com' }] }]);
      expect(body.from).toEqual({ email: 'admin@startova.example', name: 'StartOva' });
      // SendGrid requires ascending MIME preference — plain text first.
      expect(body.content.map((c: { type: string }) => c.type)).toEqual(['text/plain', 'text/html']);
    });

    it('omits the html part when there is none, rather than sending an empty one', async () => {
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 202, text: async () => '' });
      vi.stubGlobal('fetch', fetchSpy);

      await new MailService().send('u@example.com', 'Subject', 'text only');

      const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(body.content).toHaveLength(1);
      expect(body.content[0].type).toBe('text/plain');
    });

    it('attaches the logo inline when the page shows it, and only then', async () => {
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 202, text: async () => '' });
      vi.stubGlobal('fetch', fetchSpy);

      await new MailService().send('u@example.com', 'S', 'body', `<img src="cid:${LOGO_CID}">`);
      await new MailService().send('u@example.com', 'S', 'body', '<p>no logo</p>');

      const [withLogo, without] = fetchSpy.mock.calls.map(([, init]) => JSON.parse(init.body));
      expect(withLogo.attachments).toEqual([
        { content: expect.stringMatching(/^iVBOR/), type: 'image/png', filename: 'startova.png', disposition: 'inline', content_id: LOGO_CID },
      ]);
      expect(without).not.toHaveProperty('attachments');
    });

    it('NEVER returns a preview when the provider rejects the send', async () => {
      // The regression that matters: a 429 at the free-tier cap, or a 401 on a
      // rotated key, must not look like "unconfigured" to the caller. If this
      // ever returns a preview, OtpService puts the live code in an HTTP
      // response on a production server.
      const fetchSpy = vi
        .fn()
        .mockResolvedValue({ ok: false, status: 429, text: async () => '{"errors":[{"message":"maximum credits exceeded"}]}' });
      vi.stubGlobal('fetch', fetchSpy);

      const res = await new MailService().send('u@example.com', 'Your code', 'code 123456');

      expect(res.delivered).toBe(false);
      expect(res.preview).toBeUndefined();
    });

    it('NEVER returns a preview when the request itself throws', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ETIMEDOUT')));

      const res = await new MailService().send('u@example.com', 'Your code', 'code 123456');

      expect(res.delivered).toBe(false);
      expect(res.preview).toBeUndefined();
    });

    it('does not propagate provider failures — a bad key is not a 500', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => 'unauthorized' }));
      await expect(new MailService().send('u@example.com', 'S', 'body')).resolves.toBeDefined();
    });

    it('is preferred over SMTP when both are configured', async () => {
      process.env.SMTP_HOST = 'smtp.gmail.com';
      process.env.SMTP_USER = 'someone@gmail.com';
      process.env.SMTP_PASS = 'app-password';
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 202, text: async () => '' });
      vi.stubGlobal('fetch', fetchSpy);

      await new MailService().send('u@example.com', 'S', 'body');

      expect(fetchSpy).toHaveBeenCalledOnce();
    });
  });

  describe('smtp mode', () => {
    it('sends the logo as an inline part the page points at', async () => {
      const server = await mailbox();
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = String(server.port);

      const res = await new MailService().send('u@example.com', 'S', 'body', `<img src="cid:${LOGO_CID}">`);
      await server.close();

      expect(res.delivered).toBe(true);
      const message = server.received();
      expect(message).toContain('multipart/related');
      expect(message).toContain(`Content-ID: <${LOGO_CID}>`);
      expect(message).toMatch(/Content-Type: image\/png; name=startova\.png/);
      expect(message).toMatch(/Content-Disposition: inline; filename=startova\.png/);
    });
  });
});

/** A mail server on this machine that accepts one message and keeps it. */
async function mailbox() {
  let message = '';
  let inBody = false;
  const server = createServer((socket) => {
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString();
      if (inBody) {
        message += text;
        if (!message.endsWith('\r\n.\r\n')) return;
        inBody = false;
        socket.write('250 kept\r\n');
      } else if (/^DATA/i.test(text)) {
        inBody = true;
        socket.write('354 go on\r\n');
      } else if (/^QUIT/i.test(text)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return {
    port: (server.address() as AddressInfo).port,
    received: () => message,
    close: () => new Promise((done) => server.close(done)),
  };
}

describe('parseMailFrom', () => {
  it('splits RFC 5322 form into name and address', () => {
    expect(parseMailFrom('StartOva <admin@startova.example>')).toEqual({
      name: 'StartOva',
      email: 'admin@startova.example',
    });
  });

  it('accepts a bare address', () => {
    expect(parseMailFrom('admin@startova.example')).toEqual({ email: 'admin@startova.example' });
  });

  it('strips surrounding quotes from a display name', () => {
    expect(parseMailFrom('"StartOva, Support" <a@b.com>')).toEqual({ name: 'StartOva, Support', email: 'a@b.com' });
  });

  it('omits the name rather than sending an empty one', () => {
    expect(parseMailFrom('<a@b.com>')).toEqual({ email: 'a@b.com' });
  });

  it('trims incidental whitespace', () => {
    expect(parseMailFrom('  StartOva  <  a@b.com  >  ')).toEqual({ name: 'StartOva', email: 'a@b.com' });
  });
});
