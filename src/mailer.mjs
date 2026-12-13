import nodemailer from 'nodemailer';
import {apiError} from './errors.mjs';

function deliveryError(outcome) {
  return Object.assign(apiError('EMAIL_SEND_FAILED', '邮件服务暂时不可用，请稍后再试', 502), {outcome});
}

export function mailFailureOutcome(error) {
  if (error?.outcome === 'rejected') return 'rejected';
  // A lost connection or timeout around DATA can happen after acceptance.
  // Only explicit SMTP rejection or a proven pre-DATA error can be retried.
  const {code, command = '', responseCode} = error ?? {};
  if (['EAUTH', 'EENVELOPE', 'EDNS', 'EREQUIRETLS', 'SMTP_NOT_CONFIGURED'].includes(code)
      || (responseCode >= 400 && responseCode < 600 && /^(DATA|MAIL FROM|RCPT TO|AUTH\b)/.test(command))) {
    return 'rejected';
  }
  return 'unknown';
}

export async function acceptedMail(mailer, message) {
  let result;
  try {
    result = await mailer.send(message);
  } catch (error) {
    throw deliveryError(mailFailureOutcome(error));
  }
  if (Array.isArray(result?.accepted) && result.accepted.length) return;
  throw deliveryError(Array.isArray(result?.accepted) ? 'rejected' : 'unknown');
}

export function createMailer(env = process.env) {
  const configured = !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.SMTP_FROM);
  const transport = configured ? nodemailer.createTransport({
    host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 465), secure: env.SMTP_SECURE !== 'false',
    requireTLS: true, auth: {user: env.SMTP_USER, pass: env.SMTP_PASS},
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    disableFileAccess: true, disableUrlAccess: true
  }) : null;
  return {
    configured,
    send(message) {
      if (!transport) throw apiError('SMTP_NOT_CONFIGURED', '尚未配置邮件服务', 503);
      return transport.sendMail({from: env.SMTP_FROM, to: message.to, subject: message.subject,
        text: message.text, disableFileAccess: true, disableUrlAccess: true});
    },
    close() { transport?.close(); }
  };
}
