import { LOGO_IMAGE } from './email-logo-image';

/**
 * How the S logo travels with an email.
 *
 * Gmail and Outlook show neither SVG nor `data:` pictures, and a web address
 * would need a public site and is often blocked until the reader allows
 * pictures. So the page points at `cid:`, and `MailService` attaches the image
 * to every message whose page does. A preview on a web page has no
 * attachments, so there the image goes into the page itself.
 */
export const LOGO_CID = 'startova-logo';
const LOGO_FILE = 'startova.png';
const LOGO_TYPE = 'image/png';
const LOGO_SRC = `cid:${LOGO_CID}`;

/** The logo as an `<img>`. Its alt text is the letter it stands for, so the name still reads whole with pictures off. */
export function logoImg(style: string): string {
  return `<img src="${LOGO_SRC}" width="${LOGO_IMAGE.width}" height="${LOGO_IMAGE.height}" alt="S" style="${style}">`;
}

const shows = (html?: string): boolean => Boolean(html?.includes(LOGO_SRC));

/** The logo for nodemailer, when the page shows it. */
export function smtpLogo(html?: string) {
  return shows(html)
    ? { attachments: [{ filename: LOGO_FILE, content: Buffer.from(LOGO_IMAGE.base64, 'base64'), contentType: LOGO_TYPE, contentDisposition: 'inline' as const, cid: LOGO_CID }] }
    : {};
}

/** The logo for SendGrid's v3 API, when the page shows it. */
export function sendgridLogo(html?: string) {
  return shows(html)
    ? { attachments: [{ content: LOGO_IMAGE.base64, type: LOGO_TYPE, filename: LOGO_FILE, disposition: 'inline', content_id: LOGO_CID }] }
    : {};
}

/** The same page with the logo inside it, for a preview in a browser. */
export function withInlineLogo(html: string): string {
  return html.replaceAll(LOGO_SRC, `data:${LOGO_TYPE};base64,${LOGO_IMAGE.base64}`);
}
