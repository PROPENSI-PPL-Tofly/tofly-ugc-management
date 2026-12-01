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
