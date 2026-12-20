import {
  checkEvergreenSlot,
  type EvergreenSlotContext,
} from './evergreen-slot.js';
import { reportDeadlineVerdict } from '../deadline-buffer/deadline-buffer-telemetry.js';

// The verdict Tambah Konten reports to monitoring (SCRUM-298); what it sends is tested where it is
// built.
vi.mock('../deadline-buffer/deadline-buffer-telemetry.js', () => ({
  reportDeadlineVerdict: vi.fn(),
}));

// Contract 1 Okt – 31 Des, today 24 Sep — same shape as the frontend's content-schedule.test.ts,
// so this rule reads the same on both sides of the stack.
const TODAY = '2026-09-24';
const CONTEXT: EvergreenSlotContext = {
  contractStart: '2026-10-01',
  contractEnd: '2026-12-31',
  contentQuota: 6,
  evergreenScheduledCount: 3,
  bufferDays: 5,
};

describe('checkEvergreenSlot', () => {
  it('accepts Evergreen when the quota still has room', () => {
    const errors = checkEvergreenSlot(
      'evergreen',
      '2026-10-10',
      CONTEXT,
      TODAY,
    );

    expect(errors.contentType).toBeUndefined();
  });

  it('rejects Evergreen once the quota is already full', () => {
    const errors = checkEvergreenSlot(
      'evergreen',
      '2026-10-10',
      { ...CONTEXT, evergreenScheduledCount: 6 },
      TODAY,
    );

    expect(errors.contentType).toBe('Slot Evergreen sudah penuh');
  });

  // Specific content never counts against the Evergreen quota (PRD 3.4/3.7) — a full quota
  // must not block it.
  it('does not block Specific content when the Evergreen quota is full', () => {
    const errors = checkEvergreenSlot(
      'specific',
      '2026-10-10',
      { ...CONTEXT, evergreenScheduledCount: 6 },
      TODAY,
    );

    expect(errors.contentType).toBeUndefined();
  });

  // The client sends contentType as plain text; a request can skip the form entirely, so this
  // cannot trust it is one of the two values the database's content_type enum accepts.
  it('rejects a content type outside evergreen/specific', () => {
    const errors = checkEvergreenSlot('banana', '2026-10-10', CONTEXT, TODAY);

    expect(errors.contentType).toBe(
      'Tipe konten harus evergreen atau specific',
    );
  });

  // PRD 3.4/3.6: deadline must be on/after max(contract start, today) + buffer, and
  // PBI-38 AC 14: on/before the contract end minus the H-5 buffer — the line the frontend's
  // date picker holds, re-run here since a request can skip the client entirely.
  describe('deadline', () => {
    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['not a string', 42],
    ])('is required (%s)', (_case, deadline) => {
      const errors = checkEvergreenSlot('evergreen', deadline, CONTEXT, TODAY);

      expect(errors.deadline).toBe('Tanggal deadline wajib diisi');
    });

    it('rejects a deadline that is not a real calendar day', () => {
      const errors = checkEvergreenSlot(
        'evergreen',
        '2026-13-01',
        CONTEXT,
        TODAY,
      );

      expect(errors.deadline).toBe('Format tanggal deadline tidak valid');
    });

    // Distinct from the case above: this string is not even shaped like YYYY-MM-DD, so it
    // never reaches the round-trip check at all.
    it('rejects a deadline that is not shaped like a date at all', () => {
      const errors = checkEvergreenSlot(
        'evergreen',
        'not-a-date',
        CONTEXT,
        TODAY,
      );

      expect(errors.deadline).toBe('Format tanggal deadline tidak valid');
    });

    it('rejects a deadline before the buffer window', () => {
      // First allowed day is 2026-10-06 (contract starts 1 Okt, 5-day buffer).
      const errors = checkEvergreenSlot(
        'evergreen',
        '2026-10-05',
        CONTEXT,
        TODAY,
      );

      expect(errors.deadline).toBe('Deadline paling cepat 6 Okt 2026');
    });

    it('accepts the first day the buffer allows', () => {
      const errors = checkEvergreenSlot(
        'evergreen',
        '2026-10-06',
        CONTEXT,
        TODAY,
      );

      expect(errors.deadline).toBeUndefined();
    });

    it('measures the buffer from today when the contract already started', () => {
      // Contract started in the past (1 Agu); the buffer must count from today (24 Sep).
      const context = { ...CONTEXT, contractStart: '2026-08-01' };

      const errors = checkEvergreenSlot(
        'evergreen',
        '2026-09-28',
        context,
        TODAY,
      );

      expect(errors.deadline).toBe('Deadline paling cepat 29 Sep 2026');
    });

    it('rejects a deadline after the contract ends, naming the H-5 line', () => {
      const errors = checkEvergreenSlot(
        'evergreen',
        '2027-01-01',
        CONTEXT,
        TODAY,
      );

      expect(errors.deadline).toBe(
        'Deadline paling lambat 26 Des 2026 (H-5 akhir kontrak)',
      );
    });

    it.each(['2026-12-27', '2026-12-31'])(
      'rejects %s, inside the last five days of the contract (PBI-38 AC 14)',
      (deadline) => {
        const errors = checkEvergreenSlot(
          'evergreen',
          deadline,
          CONTEXT,
          TODAY,
        );

        expect(errors.deadline).toBe(
          'Deadline paling lambat 26 Des 2026 (H-5 akhir kontrak)',
        );
      },
    );

    it('accepts the H-5 day itself', () => {
      const errors = checkEvergreenSlot(
        'evergreen',
        '2026-12-26',
        CONTEXT,
        TODAY,
      );

      expect(errors.deadline).toBeUndefined();
    });

    // Peer review finding (PRD 3.6): the buffer is a global, admin-editable setting, not a
    // fixed constant — the caller (eventually SCRUM-104, reading it from the buffer settings
    // table) must be able to change it without editing this function.
    it('uses the buffer days from the context, not a hardcoded default', () => {
      const context = { ...CONTEXT, bufferDays: 10 };

      const errors = checkEvergreenSlot(
        'evergreen',
        '2026-10-10',
        context,
        TODAY,
      );

      expect(errors.deadline).toBe('Deadline paling cepat 11 Okt 2026');
    });

    // PBI-23 AC 22 (SCRUM-298): the same buffer draws the latest line, so H-5 is H-N.
    it('closes the window the buffer before the contract end, naming H-N', () => {
      const context = { ...CONTEXT, bufferDays: 10 };

      expect(
        checkEvergreenSlot('evergreen', '2026-12-21', context, TODAY).deadline,
      ).toBeUndefined();
      expect(
        checkEvergreenSlot('evergreen', '2026-12-22', context, TODAY).deadline,
      ).toBe('Deadline paling lambat 21 Des 2026 (H-10 akhir kontrak)');
    });
  });

  it('reports the quota and deadline errors independently, not just the first one found', () => {
    const errors = checkEvergreenSlot(
      'evergreen',
      '2027-01-01',
      { ...CONTEXT, evergreenScheduledCount: 6 },
      TODAY,
    );

    expect(errors).toEqual({
      contentType: 'Slot Evergreen sudah penuh',
      deadline: 'Deadline paling lambat 26 Des 2026 (H-5 akhir kontrak)',
    });
  });
});

// Monitoring (SCRUM-298): a Tambah Konten deadline reports which side of the buffer window it fell
// on, once per request, and is judged exactly as before.
describe('checkEvergreenSlot deadline monitoring', () => {
  beforeEach(() => vi.mocked(reportDeadlineVerdict).mockClear());

  it.each([
    ['2026-10-05', 'too_early', 'Deadline paling cepat 6 Okt 2026'],
    [
      '2026-12-27',
      'too_late',
      'Deadline paling lambat 26 Des 2026 (H-5 akhir kontrak)',
    ],
    ['2026-10-06', 'valid', undefined],
  ])('reports %s once as %s', (deadline, verdict, message) => {
    const errors = checkEvergreenSlot('evergreen', deadline, CONTEXT, TODAY);

    expect(errors.deadline).toBe(message);
    expect(reportDeadlineVerdict).toHaveBeenCalledExactlyOnceWith(verdict);
  });

  it('reports nothing for a deadline that is not a day at all', () => {
    checkEvergreenSlot('evergreen', 'not-a-date', CONTEXT, TODAY);
    checkEvergreenSlot('evergreen', '', CONTEXT, TODAY);

    expect(reportDeadlineVerdict).not.toHaveBeenCalled();
  });
});
