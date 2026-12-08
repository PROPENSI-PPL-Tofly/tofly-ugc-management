import { loginCodeEmail } from './login-code-email.js';

describe('loginCodeEmail', () => {
  const message = loginCodeEmail('rangga@example.com', '012345', 10);

  it('goes to the requester from Tofly with the PBI subject', () => {
    expect(message).toMatchObject({
      to: 'rangga@example.com',
      senderName: 'Tofly',
      subject: 'Kode masuk Tofly',
    });
  });

  it('carries the six-digit code with its leading zero', () => {
    expect(message.text).toContain('012345');
  });

  it('says how long the code stays valid', () => {
    expect(message.text).toContain('10 menit');
  });

  it('warns the reader never to share the code', () => {
    expect(message.text).toContain('Jangan bagikan kode ini');
  });

  // The whole body, line by line, so a lost line, blank line or line break shows up.
  it('reads as the code, its lifetime and warning, then what to do if it was not asked for', () => {
    expect(message.text).toBe(
      [
        'Kode masuk Tofly kamu: 012345',
        '',
        'Kode ini berlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun.',
        '',
        'Kalau kamu tidak meminta kode ini, abaikan saja email ini.',
      ].join('\n'),
    );
  });
});
