import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createTransport } from 'nodemailer'

type MailCredentials = { user: string; pass: string }

/** Reads KEY=value pairs from the repository root `.env` (dev / admin machine). */
function readRootEnv(): Record<string, string> {
  try {
    const text = readFileSync(resolve(app.getAppPath(), '../../.env'), 'utf8')
    const out: Record<string, string> = {}
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      let value = trimmed.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

/** Gmail SMTP credentials from the environment or the root `.env` file. */
function mailCredentials(): MailCredentials | null {
  const file = readRootEnv()
  const user = (process.env.EMAIL_USER || file.EMAIL_USER || '').trim()
  const pass = (process.env.EMAIL_PASSWORD || file.EMAIL_PASSWORD || '').trim()
  if (!user || !pass) return null
  return { user, pass }
}

export type LicenseMailInput = {
  to: string
  name: string
  licenseKey: string
  role: string
  expiresAt: string
}

const formatExpiry = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

function licenseMailBodies(input: LicenseMailInput): { subject: string; text: string; html: string } {
  const expires = formatExpiry(input.expiresAt)
  const role = input.role === 'admin' ? 'Admin' : input.role === 'user' ? 'User' : input.role
  const subject = 'Your LeadsGhr license key'
  const text = [
    `Hi ${input.name},`,
    '',
    'Your LeadsGhr license key is ready.',
    '',
    `License key: ${input.licenseKey}`,
    `Role: ${role}`,
    `Expires: ${expires}`,
    '',
    'Enter this key in LeadsGhr (desktop app or Chrome extensions) to unlock your workspace.',
    'Keep it private — one key activates once per product.',
    '',
    '— LeadsGhr',
  ].join('\n')
  const html = [
    `<p>Hi ${escapeHtml(input.name)},</p>`,
    '<p>Your LeadsGhr license key is ready.</p>',
    '<p><strong>License key</strong><br>',
    `<code style="font-size:16px;letter-spacing:0.02em">${escapeHtml(input.licenseKey)}</code></p>`,
    `<p><strong>Role:</strong> ${escapeHtml(role)}<br>`,
    `<strong>Expires:</strong> ${escapeHtml(expires)}</p>`,
    '<p>Enter this key in LeadsGhr (desktop app or Chrome extensions) to unlock your workspace. Keep it private — one key activates once per product.</p>',
    '<p>— LeadsGhr</p>',
  ].join('')
  return { subject, text, html }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Emails a newly created license key through Gmail (nodemailer + EMAIL_USER / EMAIL_PASSWORD).
 * Never logs credentials or the key.
 */
export async function sendLicenseKeyEmail(
  input: LicenseMailInput,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const creds = mailCredentials()
  if (!creds) {
    return {
      ok: false,
      message:
        'Email is not configured. Set EMAIL_USER and EMAIL_PASSWORD in the repository .env (Gmail app password).',
    }
  }
  const { subject, text, html } = licenseMailBodies(input)
  try {
    const transport = createTransport({
      service: 'gmail',
      auth: { user: creds.user, pass: creds.pass },
    })
    await transport.sendMail({
      from: `LeadsGhr <${creds.user}>`,
      to: input.to,
      subject,
      text,
      html,
    })
    return { ok: true }
  } catch {
    return {
      ok: false,
      message:
        'Could not send the license email. Check EMAIL_USER and EMAIL_PASSWORD (Gmail app password), then copy the key below.',
    }
  }
}
