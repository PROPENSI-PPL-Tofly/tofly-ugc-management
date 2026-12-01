// The emails of "Ganti Email" (SCRUM-330). Text only, like the confirmation code email (PBI-23).

import { CODE_LIFETIME_MINUTES } from '../auth/email/code-request.service.js';
import type { EmailMessage } from '../email/email-sender.js';

/**
 * The code, to the Super Admin who asked, naming the one change it approves: whose email and the
 * new address. Read before the code is typed, so a change nobody meant is caught in plain words.
 */
export function emailChangeCodeEmail(
  to: string,
  code: string,
  change: { whose: string; newEmail: string },
): EmailMessage {
  return {
    to,
    senderName: 'Tofly',
    subject: 'Kode konfirmasi ganti email Tofly',
    text: [
      `Kode konfirmasi Tofly kamu: ${code}`,
      '',
      `Kode ini hanya untuk mengganti email masuk ${change.whose} menjadi ${change.newEmail} di Pengguna Admin.`,
      `Kode berlaku selama ${CODE_LIFETIME_MINUTES} menit. Jangan bagikan kode ini kepada siapa pun.`,
      '',
      'Kalau kamu tidak meminta kode ini, segera hubungi tim Tofly.',
    ].join('\n'),
  };
}

const WIB = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "2 Desember 2026 pukul 10.00 WIB", built from parts so no locale wording can shift it. */
export function wibMoment(moment: Date): string {
  const part = Object.fromEntries(
    WIB.formatToParts(moment).map(({ type, value }) => [type, value]),
  );
  return `${part.day} ${part.month} ${part.year} pukul ${part.hour}.${part.minute} WIB`;
}

/**
 * To the address an Admin signed in with until now, after the change is committed (OWASP
 * A09:2025): who changed it and when, so an unexpected change is noticed. The old address may no
 * longer be theirs, so it never carries the code, its hash or the new address.
 */
export function emailChangedNotice(
  to: string,
  change: { by: string; at: Date },
): EmailMessage {
  return {
    to,
    senderName: 'Tofly',
    subject: 'Email masuk Tofly kamu sudah diganti',
    text: [
      `Email masuk akun Tofly kamu diganti oleh ${change.by} pada ${wibMoment(change.at)}.`,
      'Mulai sekarang akun ini tidak lagi bisa masuk dengan alamat ini.',
      '',
      'Kalau kamu tidak mengenali perubahan ini, segera hubungi tim Tofly.',
    ].join('\n'),
  };
}
