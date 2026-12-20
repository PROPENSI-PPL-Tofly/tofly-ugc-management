import { Inject, Injectable } from '@nestjs/common';
import type {
  InvoiceAdjustmentDto,
  InvoiceComponentDto,
  InvoiceContractDto,
  InvoiceSnapshotDto,
  InvoiceView,
} from '../invoices/dto/invoice-list.dto.js';
import type { InvoiceComponentKey } from '../invoices/invoice-component.js';
import {
  componentForCreator,
  type CreatorComponentDto,
} from '../invoices/line-correction.js';
import type {
  InvoiceCommentDto,
  InvoicePaymentFields,
} from '../invoices/dto/invoice-payment.dto.js';
import {
  InvoiceCommentsService,
  type InvoiceCommentReader,
} from '../invoices/invoice-comments.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import {
  PaymentProofService,
  type PaymentProofReader,
} from '../invoices/payment-proof.service.js';
import {
  forCreator as rateChangeForCreator,
  type CreatorRateChangeDto,
} from '../invoices/rate-change.js';
import { forCreator as adjustmentChangeForCreator } from '../invoices/adjustment-change.js';

// The creator's Pembayaran page (PBI-13): GET /me/invoices answers every invoice of the signed-in
// creator with its status, the breakdown or its frozen snapshot (PBI-12), the proof link once
// uploaded and the comment thread (13.1). The creator reads the same numbers the admin froze.

/** An adjustment as the creator reads it: what, why and who by name, never the admin's id. */
export type CreatorAdjustmentDto = Omit<InvoiceAdjustmentDto, 'actorId'>;

/** The four parts as the creator reads them: a corrected line without the admin's id (PBI-32). */
export type CreatorBreakdown = Record<InvoiceComponentKey, CreatorComponentDto>;

export type CreatorSnapshotDto = Omit<
  InvoiceSnapshotDto,
  'adjustments' | InvoiceComponentKey
> &
  CreatorBreakdown & {
    adjustments: CreatorAdjustmentDto[];
  };

/** The contract as the creator reads it: when an early end moved it, never why (PBI-37). */
export type CreatorContractDto = Omit<InvoiceContractDto, 'endReason'>;

/** One of the creator's invoices, under the names the admin's detail uses. */
export type CreatorInvoiceDto = Omit<
  InvoiceView,
  'adjustments' | 'components' | 'contract' | 'rateChanges' | 'snapshot'
> &
  InvoicePaymentFields & {
    contract: CreatorContractDto;
    components: CreatorBreakdown;
    adjustments: CreatorAdjustmentDto[];
    rateChanges: CreatorRateChangeDto[];
    snapshot: CreatorSnapshotDto | null;
    /** Oldest first. */
    comments: InvoiceCommentDto[];
  };

export interface CreatorInvoicesResponse {
  items: CreatorInvoiceDto[];
}

/** Named field by field, so a field added on the admin's side is not shown to the creator. */
function forCreator({
  id,
  amount,
  reason,
  actorName,
  createdAt,
}: InvoiceAdjustmentDto): CreatorAdjustmentDto {
  // A snapshot's copy carries no name: names are read live, never frozen.
  return {
    id,
    amount,
    reason,
    ...(actorName !== undefined && { actorName }),
    createdAt,
  };
}

/** Everything but why it was ended early: that reason is the admin's alone (OWASP A01). */
function contractForCreator({
  endReason: _adminOnly,
  ...contract
}: InvoiceContractDto): CreatorContractDto {
  return contract;
}

function breakdownForCreator(
  components: Record<InvoiceComponentKey, InvoiceComponentDto>,
): CreatorBreakdown {
  return {
    fixedRate: componentForCreator(components.fixedRate),
    additionalContent: componentForCreator(components.additionalContent),
    performanceBonus: componentForCreator(components.performanceBonus),
    penalty: componentForCreator(components.penalty),
  };
}

@Injectable()
export class MyInvoicesService {
  constructor(
    @Inject(InvoicesService)
    private readonly invoices: Pick<InvoicesService, 'forCreator'>,
    @Inject(PaymentProofService) private readonly proofs: PaymentProofReader,
    @Inject(InvoiceCommentsService)
    private readonly comments: InvoiceCommentReader,
  ) {}

  /** Newest period first; the proofs and the threads are read once for every invoice. */
  async list(
    creatorId: string,
    today = new Date(),
  ): Promise<CreatorInvoicesResponse> {
    const views = await this.invoices.forCreator(creatorId, today);
    const ids = views.map(({ contract }) => contract.id);

    const [proofs, threads] = await Promise.all([
      // The creator's own route to the file: the admin's would send them into AdminGuard.
      this.proofs.forContracts(ids, 'creator'),
      this.comments.forContracts(ids),
    ]);

    return {
      items: views.map((view) => ({
        ...view,
        contract: contractForCreator(view.contract),
        components: breakdownForCreator(view.components),
        adjustments: view.adjustments.map(forCreator),
        rateChanges: view.rateChanges.map(rateChangeForCreator),
        adjustmentChanges: view.adjustmentChanges.map(
          adjustmentChangeForCreator,
        ),
        snapshot: view.snapshot && {
          ...view.snapshot,
          ...breakdownForCreator(view.snapshot),
          adjustments: view.snapshot.adjustments.map(forCreator),
        },
        paymentProof: proofs.get(view.contract.id) ?? null,
        comments: threads.get(view.contract.id) ?? [],
      })),
    };
  }
}
