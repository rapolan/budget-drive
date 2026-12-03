/**
 * NoopLedgerService — active while BSV_ENABLED=false.
 *
 * Behaves exactly like the real ledger from the caller's point of view
 * (same interface, same result shape) but performs no blockchain I/O.
 * Every call is logged so you keep a local audit trail during testing
 * and can verify call sites are wired correctly before flipping the flag.
 */

import { logger } from '../../utils/logger';
import {
  LedgerService,
  LedgerAnchorParams,
  LedgerAnchorResult,
  LedgerStatus,
} from './LedgerService';

export class NoopLedgerService implements LedgerService {
  public readonly enabled = false;

  private result(): LedgerAnchorResult {
    return {
      txid: null,
      anchored: false,
      provider: 'noop',
      timestamp: new Date().toISOString(),
    };
  }

  async anchorAction(params: LedgerAnchorParams): Promise<LedgerAnchorResult> {
    logger.info('[ledger:noop] anchorAction skipped (BSV disabled)', {
      tenantId: params.tenantId,
      action: params.action,
      payloadKeys: Object.keys(params.payload),
    });
    return this.result();
  }

  async recordPayment(params: {
    tenantId: string;
    paymentId: string;
    amountCents: number;
    method: string;
  }): Promise<LedgerAnchorResult> {
    logger.info('[ledger:noop] recordPayment skipped (BSV disabled)', {
      tenantId: params.tenantId,
      paymentId: params.paymentId,
      method: params.method,
    });
    return this.result();
  }

  async issueCertificate(params: {
    tenantId: string;
    certificateId: string;
    studentId: string;
    courseCode?: string;
  }): Promise<LedgerAnchorResult> {
    logger.info('[ledger:noop] issueCertificate skipped (BSV disabled)', {
      tenantId: params.tenantId,
      certificateId: params.certificateId,
    });
    return this.result();
  }

  async recordTreasurySplit(params: {
    tenantId: string;
    sourceType: 'lesson_booking' | 'lesson_payment' | 'tip' | 'refund';
    sourceId: string;
    grossAmount: number;
    description?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    // BSV off: record nothing. This used to delegate to
    // treasuryService.createTransaction, whose Postgres write targets the
    // treasury_transactions table that no migration creates - so every
    // priced booking logged "Treasury split recording failed". The split
    // is only written once BSV is enabled (BsvLedgerService).
    logger.info('[ledger:noop] recordTreasurySplit skipped (BSV disabled)', {
      tenantId: params.tenantId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
    });
  }

  async getStatus(): Promise<LedgerStatus> {
    return { enabled: false, provider: 'noop' };
  }
}
