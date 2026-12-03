/**
 * Treasury Service - Budget Drive Protocol (BDP)
 * Patent Documentation: See PATENT_DOCUMENTATION.md - Claim #2 (Self-Funding Treasury)
 *
 * ALIGNED WITH CRAIG WRIGHT'S BITCOIN PHILOSOPHY:
 * - Uses satoshi-level transaction fees (NOT percentage extraction)
 * - Fees reflect actual computational cost (honest pricing)
 * - Scales infinitely at volume (millions of tx = profitable)
 * - No rent-seeking middleman (only cost-based fees)
 *
 * Dual-write architecture: PostgreSQL (current) + BSV blockchain (future)
 */

import pool from '../config/database';
import {
  TreasuryTransaction,
  TreasuryBalance,
  CreateTreasuryTransactionDTO,
  TreasurySplitResult,
  BDPAction,
} from '../types/treasury';
import { getProtocolWallet } from './walletService';
import { config } from '../config/env';
import { createLogger } from '../utils/logger';

const logger = createLogger('TreasuryService');

class TreasuryService {
  // BSV Price (updated periodically - in production, fetch from exchange API)
  private readonly BSV_PRICE_USD = 47.00; // Current BSV price in USD
  private readonly SATOSHIS_PER_BSV = 100000000; // 1 BSV = 100 million satoshis

  // BDP Action Fee Schedule (Craig Wright Model: Cost-Based, Not Percentage)
  private readonly BDP_FEE_SCHEDULE = {
    BDP_BOOK: 5,       // 5 sats to record booking on-chain
    BDP_PAY: 3,        // 3 sats to log payment
    BDP_PROGRESS: 2,   // 2 sats to update progress
    BDP_CERT: 10,      // 10 sats for certificate hash
    BDP_AVAIL: 1,      // 1 sat for availability update
    BDP_SYNC: 1,       // 1 sat per calendar event sync
    BDP_TIP: 0,        // Tips are free (user already paying)
    DEFAULT: 1,        // Default 1 sat for unknown actions
  };

  /**
   * Calculate satoshi-based protocol fee (Wright-Aligned Model)
   * @param actionType - BDP action type (BDP_BOOK, BDP_PAY, etc.)
   * @param grossAmount - Original transaction amount (for reference only)
   * @returns {treasurySatoshis, treasuryUSD, providerUSD}
   */
  calculateFee(actionType: string, grossAmount: number): TreasurySplitResult {
    // Get fee in satoshis (cost-based, not percentage)
    const feeSatoshis = this.BDP_FEE_SCHEDULE[actionType as keyof typeof this.BDP_FEE_SCHEDULE]
                        || this.BDP_FEE_SCHEDULE.DEFAULT;

    // Convert satoshis to USD
    const feeUSD = this.satoshisToUSD(feeSatoshis);

    // Provider gets full amount minus tiny protocol fee
    const providerAmount = grossAmount - feeUSD;

    return {
      treasury: feeUSD,           // Tiny: ~$0.000002 for 5 sats
      provider: providerAmount,   // Nearly full: $49.999998
      treasurySatoshis: feeSatoshis, // 5 sats
    };
  }

  /**
   * Convert satoshis to USD
   */
  private satoshisToUSD(satoshis: number): number {
    const bsv = satoshis / this.SATOSHIS_PER_BSV;
    const usd = bsv * this.BSV_PRICE_USD;
    return Math.round(usd * 100000000) / 100000000; // 8 decimal precision
  }

  /**
   * Get BSV price (in production, fetch from exchange)
   */
  async getBSVPrice(): Promise<number> {
    // TODO Phase 3: Fetch from WhatsOnChain or exchange API
    return this.BSV_PRICE_USD;
  }

  /**
   * Map source_type to BDP action type
   */
  private mapSourceTypeToBDPAction(sourceType: string): string {
    const mapping: Record<string, string> = {
      lesson_booking: 'BDP_BOOK',
      lesson_payment: 'BDP_PAY',
      tip: 'BDP_TIP',
      refund: 'DEFAULT',
    };
    return mapping[sourceType] || 'DEFAULT';
  }

  /**
   * Create treasury transaction (Dual-write: PG + BSV)
   *
   * Does nothing and returns null unless BSV_ENABLED is true. The
   * treasury_transactions table is not part of the schema (migrations
   * 001-009 never create it), so the old unconditional "Phase 1" Postgres
   * write failed on every booking. It runs again only once BSV is turned on
   * and the table exists.
   */
  async createTransaction(data: CreateTreasuryTransactionDTO): Promise<TreasuryTransaction | null> {
    if (!config.BSV_ENABLED) {
      logger.debug('Treasury transaction skipped (BSV disabled)', {
        tenantId: data.tenant_id,
        sourceType: data.source_type,
        sourceId: data.source_id,
      });
      return null;
    }

    logger.info('Creating treasury transaction', {
      tenantId: data.tenant_id,
      sourceType: data.source_type,
      sourceId: data.source_id,
      grossAmount: data.gross_amount,
    });

    // Calculate satoshi-based fee (NOT percentage)
    const actionType = this.mapSourceTypeToBDPAction(data.source_type);
    const feeResult = this.calculateFee(actionType, data.gross_amount);

    const { treasury, provider, treasurySatoshis } = feeResult;

    logger.debug('Calculated satoshi-based fee', {
      tenantId: data.tenant_id,
      actionType,
      treasurySatoshis,
      treasuryUSD: treasury,
      providerUSD: provider,
    });

    // Insert into PostgreSQL
    const query = `
      INSERT INTO treasury_transactions (
        tenant_id, source_type, source_id, gross_amount, treasury_split, provider_amount,
        bsv_action, bsv_satoshis, bsv_fee_satoshis, bsv_status, description, metadata
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `;

    // Enhanced metadata with satoshi tracking
    const enhancedMetadata = {
      ...(data.metadata || {}),
      fee_model: 'satoshi_based',
      bdp_action: actionType,
      fee_satoshis: treasurySatoshis,
      fee_usd: treasury,
      bsv_price_snapshot: this.BSV_PRICE_USD,
      calculated_at: new Date().toISOString(),
      craig_wright_aligned: true, // Cost-based, not percentage
    };

    const values = [
      data.tenant_id,
      data.source_type,
      data.source_id,
      data.gross_amount,
      treasury,
      provider,
      actionType, // BDP action type (BDP_BOOK, BDP_PAY, etc.)
      treasurySatoshis, // Protocol fee in satoshis
      treasurySatoshis, // Same as fee for now (in Phase 3, this will be miner fee)
      'pending', // BSV status (will be 'confirmed' when blockchain enabled)
      data.description || `${actionType} - Satoshi-level fee: ${treasurySatoshis} sats (~$${treasury.toFixed(8)})`,
      JSON.stringify(enhancedMetadata),
    ];

    const result = await pool.query(query, values);
    const transaction = result.rows[0];

    logger.info('Treasury transaction created in database', {
      tenantId: data.tenant_id,
      transactionId: transaction.id,
      actionType,
      treasurySatoshis,
    });

    // Phase 2: BSV blockchain write (enabled via BSV_ENABLED flag)
    if (config.BSV_ENABLED && config.BSV_PROTOCOL_WALLET_WIF) {
      try {
        logger.info('Broadcasting BSV transaction', {
          tenantId: data.tenant_id,
          transactionId: transaction.id,
          actionType,
        });
        const bsvTxid = await this.writeToBSVBlockchain(transaction);
        await this.updateBSVStatus(transaction.id, bsvTxid, 'confirmed');
        logger.info('BSV transaction confirmed', {
          tenantId: data.tenant_id,
          transactionId: transaction.id,
          bsvTxid,
        });
      } catch (error: any) {
        logger.error('BSV write failed (non-blocking)', error, {
          tenantId: data.tenant_id,
          transactionId: transaction.id,
          actionType,
        });
        await this.updateBSVStatus(transaction.id, null, 'failed');
        // Don't throw - allow transaction to succeed even if BSV fails
      }
    } else {
      logger.debug('BSV disabled - transaction recorded in database only', {
        tenantId: data.tenant_id,
        transactionId: transaction.id,
      });
    }

    return this.mapToTreasuryTransaction(transaction);
  }

  /**
   * Get treasury balance for tenant
   */
  async getBalance(tenantId: string): Promise<TreasuryBalance | null> {
    logger.debug('Fetching treasury balance', { tenantId });

    const query = 'SELECT * FROM treasury_balances WHERE tenant_id = $1';
    const result = await pool.query(query, [tenantId]);

    if (result.rows.length === 0) {
      logger.debug('Treasury balance not found', { tenantId });
      return null;
    }

    const balance = this.mapToTreasuryBalance(result.rows[0]);
    logger.debug('Successfully fetched treasury balance', {
      tenantId,
      currentBalance: balance.current_balance,
      transactionCount: balance.transaction_count,
    });

    return balance;
  }

  /**
   * Get recent treasury transactions
   */
  async getRecentTransactions(tenantId: string, limit = 50): Promise<TreasuryTransaction[]> {
    logger.debug('Fetching recent treasury transactions', { tenantId, limit });

    const query = `
      SELECT * FROM treasury_transactions
      WHERE tenant_id = $1
      ORDER BY created_at DESC
      LIMIT $2
    `;
    const result = await pool.query(query, [tenantId, limit]);

    logger.debug('Successfully fetched treasury transactions', {
      tenantId,
      count: result.rows.length,
    });

    return result.rows.map(this.mapToTreasuryTransaction);
  }

  /**
   * Get treasury statistics for tenant
   */
  async getStatistics(tenantId: string) {
    const startTime = Date.now();
    logger.info('Calculating treasury statistics', { tenantId });

    const balanceQuery = 'SELECT * FROM treasury_balances WHERE tenant_id = $1';
    const balanceResult = await pool.query(balanceQuery, [tenantId]);

    const statsQuery = `
      SELECT
        COUNT(*) as total_transactions,
        SUM(gross_amount) as total_gross,
        SUM(treasury_split) as total_treasury,
        SUM(provider_amount) as total_provider,
        MIN(created_at) as first_transaction,
        MAX(created_at) as last_transaction
      FROM treasury_transactions
      WHERE tenant_id = $1
    `;
    const statsResult = await pool.query(statsQuery, [tenantId]);

    const duration = Date.now() - startTime;
    logger.info('Successfully calculated treasury statistics', {
      tenantId,
      totalTransactions: statsResult.rows[0].total_transactions,
      totalTreasury: statsResult.rows[0].total_treasury,
      duration: `${duration}ms`,
    });

    return {
      balance: balanceResult.rows[0] || null,
      statistics: statsResult.rows[0],
    };
  }

  /**
   * Log BDP action (for comprehensive blockchain activity tracking)
   */
  async logBDPAction(
    tenantId: string,
    actionType: BDPAction['action_type'],
    actionData: string,
    options: {
      userId?: string;
      entityId?: string;
      entityType?: string;
      description?: string;
      metadata?: Record<string, any>;
    } = {}
  ): Promise<BDPAction> {
    logger.info('Logging BDP action', {
      tenantId,
      actionType,
      entityId: options.entityId,
      entityType: options.entityType,
    });

    const query = `
      INSERT INTO bdp_actions_log (
        tenant_id, action_type, action_data, user_id, entity_id, entity_type,
        bsv_status, description, metadata
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `;

    const values = [
      tenantId,
      actionType,
      actionData,
      options.userId || null,
      options.entityId || null,
      options.entityType || null,
      'pending', // Will be 'confirmed' when BSV enabled
      options.description || null,
      options.metadata ? JSON.stringify(options.metadata) : null,
    ];

    const result = await pool.query(query, values);
    const bdpAction = this.mapToBDPAction(result.rows[0]);

    logger.info('Successfully logged BDP action', {
      tenantId,
      actionId: bdpAction.id,
      actionType,
    });

    return bdpAction;
  }

  /**
   * Write treasury transaction to BSV blockchain
   * This sends satoshis to the protocol wallet and includes OP_RETURN metadata
   */
  private async writeToBSVBlockchain(transaction: any): Promise<string> {
    const wallet = getProtocolWallet();

    // Create OP_RETURN memo with transaction metadata
    const memo = `BDP:${transaction.bsv_action}|ID:${transaction.id}|SATS:${transaction.bsv_satoshis}`;

    // Send the satoshi fee to ourselves (protocol wallet)
    // In production, this would go to a separate collection wallet
    const result = await wallet.sendSats({
      toAddress: wallet.getAddress(), // Send to self for now
      amountSats: transaction.bsv_satoshis,
      memo: memo,
    });

    if (!result.success) {
      throw new Error(result.error || 'BSV transaction failed');
    }

    return result.txid;
  }

  /**
   * Update BSV transaction status in database
   */
  private async updateBSVStatus(
    transactionId: string,
    bsvTxid: string | null,
    status: 'pending' | 'confirmed' | 'failed'
  ): Promise<void> {
    const query = `
      UPDATE treasury_transactions
      SET bsv_txid = $1, bsv_status = $2, confirmed_at = $3
      WHERE id = $4
    `;
    const confirmedAt = status === 'confirmed' ? new Date() : null;
    await pool.query(query, [bsvTxid, status, confirmedAt, transactionId]);
  }

  // Mapping helpers
  private mapToTreasuryTransaction(row: any): TreasuryTransaction {
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      source_type: row.source_type,
      source_id: row.source_id,
      gross_amount: parseFloat(row.gross_amount),
      treasury_split: parseFloat(row.treasury_split),
      provider_amount: parseFloat(row.provider_amount),
      bsv_txid: row.bsv_txid,
      bsv_action: row.bsv_action,
      bsv_satoshis: row.bsv_satoshis,
      bsv_fee_satoshis: row.bsv_fee_satoshis || 5,
      bsv_status: row.bsv_status,
      description: row.description,
      metadata: row.metadata,
      created_at: row.created_at,
      confirmed_at: row.confirmed_at,
    };
  }

  private mapToTreasuryBalance(row: any): TreasuryBalance {
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      total_collected: parseFloat(row.total_collected),
      total_spent: parseFloat(row.total_spent),
      current_balance: parseFloat(row.current_balance),
      bsv_wallet_address: row.bsv_wallet_address,
      bsv_wallet_balance_satoshis: row.bsv_wallet_balance_satoshis,
      transaction_count: row.transaction_count,
      last_transaction_at: row.last_transaction_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private mapToBDPAction(row: any): BDPAction {
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      action_type: row.action_type,
      action_data: row.action_data,
      bsv_txid: row.bsv_txid,
      bsv_fee_satoshis: row.bsv_fee_satoshis || 5,
      bsv_status: row.bsv_status,
      user_id: row.user_id,
      entity_id: row.entity_id,
      entity_type: row.entity_type,
      description: row.description,
      metadata: row.metadata,
      created_at: row.created_at,
      confirmed_at: row.confirmed_at,
    };
  }
}

export default new TreasuryService();
