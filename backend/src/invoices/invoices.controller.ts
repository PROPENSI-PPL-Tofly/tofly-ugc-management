import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard, type AdminRequest } from '../auth/admin.guard.js';
import { unauthenticated } from '../auth/creator-request.js';
import { checkPaging, DEFAULT_PAGE_SIZE } from '../creators/paging.js';
import type {
  InvoiceDetail,
  InvoiceListResponse,
} from './dto/invoice-list.dto.js';
import {
  InvoiceCommandService,
  type InvoiceCommands,
} from './invoice-command.service.js';
import { checkInvoiceFilters } from './invoice-filters.js';
import { checkInvoiceSort } from './invoice-sort.js';
import {
  InvoicesService,
  type InvoiceDetailReader,
  type InvoiceLister,
} from './invoices.service.js';
import { checkFinalizeRequest } from './finalize-request.js';
import { checkManualAdjustment } from './manual-adjustment.js';
import {
  checkLineCorrection,
  checkLinePlatform,
  type LineKey,
} from './line-correction.js';

/** The admin behind a write, or a 401 for anyone else (OWASP A01). */
function adminId(request: Pick<AdminRequest, 'principal'>): string {
  if (request.principal?.role !== 'admin') throw unauthenticated();
  return request.principal.userId;
}

@Controller('invoices')
@UseGuards(AdminGuard)
export class InvoicesController {
  constructor(
    @Inject(InvoicesService)
    private readonly invoices: InvoiceLister & InvoiceDetailReader,
    @Inject(InvoiceCommandService)
    private readonly commands: InvoiceCommands,
  ) {}

  @Get()
  async list(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(DEFAULT_PAGE_SIZE), ParseIntPipe)
    pageSize: number,
    @Query('q') q?: string,
    @Query('contract') contract?: string,
    @Query('status') status?: string,
    @Query('contractEndFrom') contractEndFrom?: string,
    @Query('contractEndTo') contractEndTo?: string,
    @Query('sort') sort?: string,
    @Query('order') order?: string,
  ): Promise<InvoiceListResponse> {
    return this.invoices.list(
      checkPaging(page, pageSize),
      new Date(),
      checkInvoiceFilters(q, contract, status, contractEndFrom, contractEndTo),
      checkInvoiceSort(sort, order),
    );
  }

  @Get(':creatorId')
  async detail(
    @Param('creatorId', ParseUUIDPipe) creatorId: string,
    // Which of the creator's contracts; the one the table describes when none is named.
    @Query('contract', new ParseUUIDPipe({ optional: true }))
    contractId?: string,
  ): Promise<InvoiceDetail> {
    const detail = await this.invoices.detail(
      creatorId,
      new Date(),
      contractId,
    );

    if (!detail) {
      throw new NotFoundException({
        code: 'INVOICE_NOT_FOUND',
        message: 'Creator tidak ditemukan atau belum punya kontrak',
      });
    }

    return detail;
  }

  @Post(':contractId/adjustments')
  async addAdjustment(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Body() body: unknown,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    if (request.principal?.role !== 'admin') throw unauthenticated();

    return this.commands.addAdjustment(
      contractId,
      checkManualAdjustment(body),
      request.principal.userId,
    );
  }

  // PBI-32 (32.2): an adjustment is edited or deleted with the same rules as adding one (AC 6),
  // looked up within the contract the path names (OWASP A01).

  @Patch(':contractId/adjustments/:adjustmentId')
  async updateAdjustment(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Param('adjustmentId', new ParseUUIDPipe()) adjustmentId: string,
    @Body() body: unknown,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    const actor = adminId(request);
    return this.commands.updateAdjustment(
      contractId,
      adjustmentId,
      checkManualAdjustment(body),
      actor,
    );
  }

  @Delete(':contractId/adjustments/:adjustmentId')
  async deleteAdjustment(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Param('adjustmentId', new ParseUUIDPipe()) adjustmentId: string,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    return this.commands.deleteAdjustment(
      contractId,
      adjustmentId,
      adminId(request),
    );
  }

  @Post(':contractId/finalize')
  async finalize(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Body() body: unknown,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    if (request.principal?.role !== 'admin') throw unauthenticated();

    return this.commands.finalize(
      contractId,
      request.principal.userId,
      new Date(),
      checkFinalizeRequest(body),
    );
  }

  // PBI-32 (32.1): PUT gives a frozen line a new amount (0 removes it), DELETE returns it to the
  // amount Finalize froze. A penalty line is one per content, a bonus line one per platform too.

  @Put(':contractId/lines/penalty/:contentId')
  async correctPenaltyLine(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Param('contentId', new ParseUUIDPipe()) contentId: string,
    @Body() body: unknown,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    const actor = adminId(request);
    const key: LineKey = { component: 'penalty', contentId };
    return this.commands.correctLine(
      contractId,
      key,
      checkLineCorrection(body),
      actor,
    );
  }

  @Delete(':contractId/lines/penalty/:contentId')
  async revertPenaltyLine(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Param('contentId', new ParseUUIDPipe()) contentId: string,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    const actor = adminId(request);
    return this.commands.revertLine(
      contractId,
      { component: 'penalty', contentId },
      actor,
    );
  }

  @Put(':contractId/lines/performance-bonus/:contentId/:platform')
  async correctBonusLine(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Param('contentId', new ParseUUIDPipe()) contentId: string,
    @Param('platform') platform: string,
    @Body() body: unknown,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    const actor = adminId(request);
    const key: LineKey = {
      component: 'performanceBonus',
      contentId,
      platform: checkLinePlatform(platform),
    };
    return this.commands.correctLine(
      contractId,
      key,
      checkLineCorrection(body),
      actor,
    );
  }

  @Delete(':contractId/lines/performance-bonus/:contentId/:platform')
  async revertBonusLine(
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Param('contentId', new ParseUUIDPipe()) contentId: string,
    @Param('platform') platform: string,
    @Req() request: Pick<AdminRequest, 'principal'>,
  ) {
    const actor = adminId(request);
    return this.commands.revertLine(
      contractId,
      {
        component: 'performanceBonus',
        contentId,
        platform: checkLinePlatform(platform),
      },
      actor,
    );
  }
}
