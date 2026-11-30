import {
  BadRequestException,
  ParseUUIDPipe,
  RequestMethod,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AdminGuard } from '../auth/admin.guard.js';
import { InvoiceCommandService } from './invoice-command.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';

describe('InvoicesController', () => {
  it('is open to signed-in admins only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, InvoicesController)).toEqual([
      AdminGuard,
    ]);
  });

  let controller: InvoicesController;

  // The reads and the admin's commands are two collaborators: each stub has only its own side.
  const service = {
    list: vi.fn(),
    detail: vi.fn(),
  };
  const commands = {
    addAdjustment: vi.fn(),
    finalize: vi.fn(),
    correctLine: vi.fn(),
    revertLine: vi.fn(),
    updateAdjustment: vi.fn(),
    deleteAdjustment: vi.fn(),
  };

  const response = {
    items: [],
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
    summary: {
      total: 0,
      runningInvoices: 0,
      formulaSet: false,
    },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    service.list.mockResolvedValue(response);

    const module = await Test.createTestingModule({
      controllers: [InvoicesController],
      providers: [
        { provide: InvoicesService, useValue: service },
        { provide: InvoiceCommandService, useValue: commands },
      ],
    }).compile();

    controller = module.get(InvoicesController);
  });

  it('hands the requested page, today and no filters to the service', async () => {
    await expect(controller.list(2, 25)).resolves.toBe(response);
    expect(service.list).toHaveBeenCalledWith(
      { page: 2, pageSize: 25 },
      expect.any(Date),
      {},
      { key: 'action', order: 'asc' },
    );
  });

  it('hands the trimmed search word and checked contract status to the service', async () => {
    await controller.list(1, 10, '  Rangga ', 'active');

    expect(service.list).toHaveBeenCalledWith(
      { page: 1, pageSize: 10 },
      expect.any(Date),
      { q: 'Rangga', contract: 'active' },
      { key: 'action', order: 'asc' },
    );
  });

  it('rejects an unsupported contract status without asking the service', async () => {
    await expect(
      controller.list(1, 10, undefined, 'none'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(service.list).not.toHaveBeenCalled();
  });

  it('rejects a page below one without asking the service', async () => {
    await expect(controller.list(0, 10)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(service.list).not.toHaveBeenCalled();
  });

  it('caps the page size so one request cannot pull every invoice', async () => {
    await expect(controller.list(1, 51)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.list(1, 50)).resolves.toBe(response);
  });

  it('hands the checked invoice status filter to the service', async () => {
    await controller.list(1, 10, undefined, undefined, 'paid');

    expect(service.list).toHaveBeenCalledWith(
      { page: 1, pageSize: 10 },
      expect.any(Date),
      { status: 'paid' },
      { key: 'action', order: 'asc' },
    );
  });

  it('rejects an unsupported invoice status without asking the service', async () => {
    await expect(
      controller.list(1, 10, undefined, undefined, 'hacked'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(service.list).not.toHaveBeenCalled();
  });

  it("answers one creator's invoice as of today", async () => {
    const detail = { creatorId: 'creator-1' };
    service.detail.mockResolvedValue(detail);

    await expect(controller.detail('creator-1')).resolves.toBe(detail);

    expect(service.detail).toHaveBeenCalledWith(
      'creator-1',
      expect.any(Date),
      undefined,
    );
  });

  it("answers the invoice of the creator's contract it is asked for", async () => {
    service.detail.mockResolvedValue({ creatorId: 'creator-1' });

    await controller.detail('creator-1', 'contract-1');

    expect(service.detail).toHaveBeenCalledWith(
      'creator-1',
      expect.any(Date),
      'contract-1',
    );
  });

  it('answers 404 with a readable code when the creator has no invoice', async () => {
    service.detail.mockResolvedValue(null);

    await expect(controller.detail('creator-1')).rejects.toMatchObject({
      response: { code: 'INVOICE_NOT_FOUND' },
    });
    expect(service.detail).toHaveBeenCalledWith(
      'creator-1',
      expect.any(Date),
      undefined,
    );
  });

  it('tells the admin in Indonesian why there is no invoice', async () => {
    service.detail.mockResolvedValue(null);

    await expect(controller.detail('creator-1')).rejects.toMatchObject({
      response: {
        message: 'Creator tidak ditemukan atau belum punya kontrak',
      },
    });
  });

  it('hands the requested sort order to the service', async () => {
    await controller.list(
      1,
      10,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'total',
      'desc',
    );

    expect(service.list).toHaveBeenCalledWith(
      { page: 1, pageSize: 10 },
      expect.any(Date),
      {},
      { key: 'total', order: 'desc' },
    );
  });

  it('rejects an unsupported sort key or direction', async () => {
    await expect(
      controller.list(
        1,
        10,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'bonus',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.list(
        1,
        10,
        undefined,
        undefined,
        undefined,
        'name',
        undefined,
        undefined,
        'sideways',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(service.list).not.toHaveBeenCalled();
  });

  describe('manual adjustments and finalize', () => {
    const contractId = '11111111-1111-4111-8111-111111111111';
    const admin = {
      principal: { userId: 'admin-1', role: 'admin' as const },
    };

    // OWASP Top 10:2025 A01 — actor identity must come from the authenticated principal.
    it('records the adjustment as the signed-in admin with the checked body', async () => {
      const saved = { id: 'adj-1', invoiceStatus: 'accruing' };
      commands.addAdjustment.mockResolvedValue(saved);

      await expect(
        controller.addAdjustment(
          contractId,
          { amount: 25_000, reason: '  Approved campaign adjustment ' },
          admin,
        ),
      ).resolves.toBe(saved);

      expect(commands.addAdjustment).toHaveBeenCalledWith(
        contractId,
        { amount: 25_000, reason: 'Approved campaign adjustment' },
        'admin-1',
      );
    });

    // OWASP Top 10:2025 A10 — invalid input must not reach the service.
    it('rejects an invalid adjustment without asking the service', async () => {
      await expect(
        controller.addAdjustment(contractId, { amount: 0, reason: '' }, admin),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(commands.addAdjustment).not.toHaveBeenCalled();
    });

    // OWASP Top 10:2025 A01 — who finalized comes from the authenticated principal.
    it('finalizes as the signed-in admin, as of the time of the request', async () => {
      const finalized = { invoiceStatus: 'finalized' };
      commands.finalize.mockResolvedValue(finalized);

      await expect(controller.finalize(contractId, {}, admin)).resolves.toBe(
        finalized,
      );

      expect(commands.finalize).toHaveBeenCalledWith(
        contractId,
        'admin-1',
        expect.any(Date),
        { acceptPendingBonus: false },
      );
    });

    it('passes on that the admin accepted freezing a pending bonus', async () => {
      commands.finalize.mockResolvedValue({ invoiceStatus: 'finalized' });

      await controller.finalize(
        contractId,
        { acceptPendingBonus: true },
        admin,
      );

      expect(commands.finalize).toHaveBeenCalledWith(
        contractId,
        'admin-1',
        expect.any(Date),
        { acceptPendingBonus: true },
      );
    });

    // OWASP Top 10:2025 A08 — a body trying to set what the server decides never reaches it.
    it('rejects a finalize body it does not take without asking the service', async () => {
      await expect(
        controller.finalize(contractId, { status: 'finalized' }, admin),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(commands.finalize).not.toHaveBeenCalled();
    });

    // OWASP Top 10:2025 A01 — reject missing and non-admin principals.
    it.each([
      ['no principal', {}],
      [
        'a creator principal',
        {
          principal: {
            userId: 'user-2',
            role: 'creator' as const,
            creatorId: 'creator-2',
          },
        },
      ],
    ])('refuses both writes for %s', async (_case, request) => {
      await expect(
        controller.addAdjustment(
          contractId,
          { amount: 10, reason: 'Koreksi' },
          request,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      await expect(
        controller.finalize(contractId, {}, request),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(commands.addAdjustment).not.toHaveBeenCalled();
      expect(commands.finalize).not.toHaveBeenCalled();
    });

    // Command query separation: writes reach the admin's commands, reads the invoice reads.
    it('sends each write to the commands and each read to the invoice reads', async () => {
      service.detail.mockResolvedValue({ creatorId: 'creator-1' });
      commands.addAdjustment.mockResolvedValue({ id: 'adj-1' });
      commands.finalize.mockResolvedValue({ invoiceStatus: 'finalized' });

      await controller.list(1, 10);
      await controller.detail(contractId);
      await controller.addAdjustment(
        contractId,
        { amount: 10, reason: 'Koreksi' },
        admin,
      );
      await controller.finalize(contractId, {}, admin);

      expect(service.list).toHaveBeenCalledTimes(1);
      expect(service.detail).toHaveBeenCalledTimes(1);
      expect(commands.addAdjustment).toHaveBeenCalledTimes(1);
      expect(commands.finalize).toHaveBeenCalledTimes(1);
    });
  });

  // PBI-32 (32.1): PUT corrects a frozen line, DELETE reverts it; a penalty line per content, a
  // bonus line per content and platform.
  describe('line corrections', () => {
    const contractId = '11111111-1111-4111-8111-111111111111';
    const contentId = '22222222-2222-4222-8222-222222222222';
    const admin = {
      principal: { userId: 'admin-1', role: 'admin' as const },
    };
    const corrected = { invoiceStatus: 'finalized', line: {}, snapshot: {} };

    type LineRoute =
      | 'correctPenaltyLine'
      | 'revertPenaltyLine'
      | 'correctBonusLine'
      | 'revertBonusLine';

    function route(method: LineRoute) {
      const handler = InvoicesController.prototype[method];
      return {
        path: Reflect.getMetadata(PATH_METADATA, handler),
        method: Reflect.getMetadata(METHOD_METADATA, handler),
      };
    }

    /** The pipes on each named path parameter of a route. */
    function paramPipes(method: LineRoute): Record<string, unknown[]> {
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        InvoicesController,
        method,
      ) as Record<string, { data?: string; pipes: unknown[] }>;
      return Object.fromEntries(
        Object.values(args)
          .filter((arg) => typeof arg.data === 'string')
          .map((arg) => [arg.data, arg.pipes]),
      );
    }

    beforeEach(() => {
      commands.correctLine.mockResolvedValue(corrected);
      commands.revertLine.mockResolvedValue(corrected);
    });

    it('serves PUT and DELETE on the penalty line and on the bonus line of one platform', () => {
      expect(route('correctPenaltyLine')).toEqual({
        path: ':contractId/lines/penalty/:contentId',
        method: RequestMethod.PUT,
      });
      expect(route('revertPenaltyLine')).toEqual({
        path: ':contractId/lines/penalty/:contentId',
        method: RequestMethod.DELETE,
      });
      expect(route('correctBonusLine')).toEqual({
        path: ':contractId/lines/performance-bonus/:contentId/:platform',
        method: RequestMethod.PUT,
      });
      expect(route('revertBonusLine')).toEqual({
        path: ':contractId/lines/performance-bonus/:contentId/:platform',
        method: RequestMethod.DELETE,
      });
    });

    it.each([
      'correctPenaltyLine',
      'revertPenaltyLine',
      'correctBonusLine',
      'revertBonusLine',
    ] as const)(
      'turns a malformed contract or content id on %s into a 400 before the commands run',
      (method) => {
        const pipes = paramPipes(method);
        expect(pipes.contractId).toEqual([expect.any(ParseUUIDPipe)]);
        expect(pipes.contentId).toEqual([expect.any(ParseUUIDPipe)]);
      },
    );

    // OWASP A01: who corrected it comes from the authenticated principal, never the body.
    it('corrects the penalty line as the signed-in admin with the checked body', async () => {
      await expect(
        controller.correctPenaltyLine(
          contractId,
          contentId,
          { amount: 0, reason: '  Hapus dari Penalti ' },
          admin,
        ),
      ).resolves.toBe(corrected);

      expect(commands.correctLine).toHaveBeenCalledWith(
        contractId,
        { component: 'penalty', contentId },
        { amount: 0, reason: 'Hapus dari Penalti' },
        'admin-1',
      );
    });

    it('corrects the bonus line of the named platform', async () => {
      await expect(
        controller.correctBonusLine(
          contractId,
          contentId,
          'tiktok',
          { amount: 15_000, reason: 'Views ganda' },
          admin,
        ),
      ).resolves.toBe(corrected);

      expect(commands.correctLine).toHaveBeenCalledWith(
        contractId,
        { component: 'performanceBonus', contentId, platform: 'tiktok' },
        { amount: 15_000, reason: 'Views ganda' },
        'admin-1',
      );
    });

    it('reverts the penalty line and the bonus line as the signed-in admin', async () => {
      await expect(
        controller.revertPenaltyLine(contractId, contentId, admin),
      ).resolves.toBe(corrected);
      await expect(
        controller.revertBonusLine(contractId, contentId, 'instagram', admin),
      ).resolves.toBe(corrected);

      expect(commands.revertLine).toHaveBeenNthCalledWith(
        1,
        contractId,
        { component: 'penalty', contentId },
        'admin-1',
      );
      expect(commands.revertLine).toHaveBeenNthCalledWith(
        2,
        contractId,
        { component: 'performanceBonus', contentId, platform: 'instagram' },
        'admin-1',
      );
    });

    // OWASP A10: an invalid body or platform never reaches the commands.
    it('rejects an invalid correction without asking the commands', async () => {
      await expect(
        controller.correctPenaltyLine(
          contractId,
          contentId,
          { amount: -1, reason: '' },
          admin,
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(commands.correctLine).not.toHaveBeenCalled();
    });

    it('rejects a platform the app does not know on both bonus routes', async () => {
      await expect(
        controller.correctBonusLine(
          contractId,
          contentId,
          'youtube',
          { amount: 0, reason: 'Hapus' },
          admin,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        controller.revertBonusLine(contractId, contentId, 'youtube', admin),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(commands.correctLine).not.toHaveBeenCalled();
      expect(commands.revertLine).not.toHaveBeenCalled();
    });

    // OWASP A01: reject missing and non-admin principals before anything else is read.
    it.each([
      ['no principal', {}],
      [
        'a creator principal',
        {
          principal: {
            userId: 'user-2',
            role: 'creator' as const,
            creatorId: 'creator-2',
          },
        },
      ],
    ])('refuses every line route for %s', async (_case, request) => {
      const body = { amount: 0, reason: 'Hapus' };
      for (const attempt of [
        controller.correctPenaltyLine(contractId, contentId, body, request),
        controller.revertPenaltyLine(contractId, contentId, request),
        controller.correctBonusLine(
          contractId,
          contentId,
          'tiktok',
          body,
          request,
        ),
        controller.revertBonusLine(contractId, contentId, 'tiktok', request),
      ]) {
        await expect(attempt).rejects.toBeInstanceOf(UnauthorizedException);
      }

      expect(commands.correctLine).not.toHaveBeenCalled();
      expect(commands.revertLine).not.toHaveBeenCalled();
    });
  });

  // PBI-32 (32.2): PATCH edits an adjustment, DELETE removes it, both within the named contract.
  describe('adjustment edits', () => {
    const contractId = '11111111-1111-4111-8111-111111111111';
    const adjustmentId = '33333333-3333-4333-8333-333333333333';
    const admin = {
      principal: { userId: 'admin-1', role: 'admin' as const },
    };
    const changed = {
      invoiceStatus: 'finalized',
      version: 5,
      adjustment: null,
      snapshot: {},
    };

    type AdjustmentRoute = 'updateAdjustment' | 'deleteAdjustment';

    beforeEach(() => {
      commands.updateAdjustment.mockResolvedValue(changed);
      commands.deleteAdjustment.mockResolvedValue(changed);
    });

    it('serves PATCH and DELETE on one adjustment of a contract', () => {
      for (const [method, verb] of [
        ['updateAdjustment', RequestMethod.PATCH],
        ['deleteAdjustment', RequestMethod.DELETE],
      ] as const) {
        const handler = InvoicesController.prototype[method];
        expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
          ':contractId/adjustments/:adjustmentId',
        );
        expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(verb);
      }
    });

    // OWASP Top 10:2025 A05 (Injection): an id that is not a UUID never reaches a query.
    it.each(['updateAdjustment', 'deleteAdjustment'] as const)(
      'turns a malformed contract or adjustment id on %s into a 400 before the commands run',
      (method: AdjustmentRoute) => {
        const args = Reflect.getMetadata(
          ROUTE_ARGS_METADATA,
          InvoicesController,
          method,
        ) as Record<string, { data?: string; pipes: unknown[] }>;
        const pipes = Object.fromEntries(
          Object.values(args)
            .filter((arg) => typeof arg.data === 'string')
            .map((arg) => [arg.data, arg.pipes]),
        );
        expect(pipes.contractId).toEqual([expect.any(ParseUUIDPipe)]);
        expect(pipes.adjustmentId).toEqual([expect.any(ParseUUIDPipe)]);
      },
    );

    // OWASP Top 10:2025 A01 (Broken Access Control): who edited it comes from the session.
    it('edits the adjustment as the signed-in admin with the checked body', async () => {
      await expect(
        controller.updateAdjustment(
          contractId,
          adjustmentId,
          { amount: -25_000, reason: '  Salah input ' },
          admin,
        ),
      ).resolves.toBe(changed);

      expect(commands.updateAdjustment).toHaveBeenCalledExactlyOnceWith(
        contractId,
        adjustmentId,
        { amount: -25_000, reason: 'Salah input' },
        'admin-1',
      );
    });

    it('deletes the adjustment as the signed-in admin', async () => {
      await expect(
        controller.deleteAdjustment(contractId, adjustmentId, admin),
      ).resolves.toBe(changed);

      expect(commands.deleteAdjustment).toHaveBeenCalledExactlyOnceWith(
        contractId,
        adjustmentId,
        'admin-1',
      );
    });

    // OWASP Top 10:2025 A08 (Software and Data Integrity Failures): same rules as adding one.
    it.each([
      ['a zero amount', { amount: 0, reason: 'x' }],
      ['an empty reason', { amount: 5, reason: '   ' }],
      [
        'a field the server sets',
        { amount: 5, reason: 'x', actor_user_id: 'someone' },
      ],
    ])('refuses %s with 422 before the commands run', async (_case, body) => {
      await expect(
        controller.updateAdjustment(contractId, adjustmentId, body, admin),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(commands.updateAdjustment).not.toHaveBeenCalled();
    });

    it('answers 401 to a principal that is not an admin', async () => {
      const creator = {
        principal: { userId: 'creator-1', role: 'creator' },
      } as never;

      for (const attempt of [
        controller.updateAdjustment(
          contractId,
          adjustmentId,
          { amount: 5, reason: 'x' },
          creator,
        ),
        controller.deleteAdjustment(contractId, adjustmentId, creator),
      ]) {
        await expect(attempt).rejects.toBeInstanceOf(UnauthorizedException);
      }
      expect(commands.updateAdjustment).not.toHaveBeenCalled();
      expect(commands.deleteAdjustment).not.toHaveBeenCalled();
    });
  });
});
