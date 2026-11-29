import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { fromMinor, roundMoney, toDecimal } from '../src/lib/money.js';
import { seedMasterData } from '../src/import/seedMaster.js';
import { importOutboxFile } from '../src/import/importService.js';
import { reconcileDay } from '../src/reconciliation/reconciliationService.js';
import { getDailyDashboard } from '../src/dashboard/dashboardService.js';

const prisma = new PrismaClient();
const DATA_PACKAGE_DIR = path.resolve(__dirname, '../../../data_package');
const OUTBOX_DIR = path.join(DATA_PACKAGE_DIR, 'outbox');

describe('Money Arithmetic & Reconciliation Rules', () => {
  it('rounds half-up to the cent without floating point error', () => {
    expect(roundMoney(toDecimal('1.837').times('0.69')).toFixed(2)).toBe('1.27');
    expect(roundMoney(toDecimal('8.95').times('0.095')).toFixed(2)).toBe('0.85');
    expect(roundMoney(toDecimal('4.25').times('0.095')).toFixed(2)).toBe('0.40');
    expect(roundMoney(toDecimal('0.005')).toFixed(2)).toBe('0.01');
    expect(fromMinor(465).toFixed(2)).toBe('4.65');
    expect(fromMinor(-411).toFixed(2)).toBe('-4.11');
  });

  describe('Full day BL01 2026-10-01 Dashboard & Reconciliation', () => {
    beforeAll(async () => {
      await prisma.accountCharge.deleteMany();
      await prisma.cashDrop.deleteMany();
      await prisma.giftCardActivity.deleteMany();
      await prisma.transactionTax.deleteMany();
      await prisma.transactionTender.deleteMany();
      await prisma.transactionLine.deleteMany();
      await prisma.transaction.deleteMany();
      await prisma.shiftSummary.deleteMany();
      await prisma.eodSummary.deleteMany();
      await prisma.processedFile.deleteMany();
      await prisma.priceListItem.deleteMany();
      await seedMasterData(prisma, DATA_PACKAGE_DIR);

      // Import PRICELIST + all BL01 2026-10-01 files (TLOG 1..7, SHIFT 1..2, EOD)
      const filesToImport = [
        'PRICELIST_BL01.xml',
        'TLOG_BL01_000001.xml',
        'TLOG_BL01_000002.xml',
        'TLOG_BL01_000003.xml',
        'TLOG_BL01_000004.xml',
        'TLOG_BL01_000005.xml',
        'TLOG_BL01_000006.xml',
        'TLOG_BL01_000007.xml',
        'SHIFT_BL01_20261001_1.xml',
        'SHIFT_BL01_20261001_2.xml',
        'EOD_BL01_20261001.xml',
      ];
      for (const f of filesToImport) {
        const p = path.join(OUTBOX_DIR, f);
        if (fs.existsSync(p)) {
          await importOutboxFile(prisma, p);
        }
      }
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it('computes dashboard metrics for BL01 2026-10-01', async () => {
      const dash = await getDailyDashboard(prisma, 'BL01', '2026-10-01');
      expect(dash.headline.transactionCount).toBeGreaterThan(0);
      expect(Number(dash.headline.totalSales)).toBeGreaterThan(0);
      expect(Number(dash.headline.counterSales) + Number(dash.headline.selfCheckoutSales)).toBeCloseTo(
        Number(dash.headline.totalSales),
        2
      );
      expect(dash.tenders.length).toBeGreaterThan(0);
      expect(dash.departments.length).toBeGreaterThan(0);
      expect(dash.watchList.length).toBeGreaterThan(0);
    });

    it('reconciles BL01 2026-10-01 against EOD and SHIFT summaries', async () => {
      const recon = await reconcileDay(prisma, 'BL01', '2026-10-01');
      expect(recon.hasEodSummary).toBe(true);
      expect(recon.summaryTotals).toHaveLength(4);
      expect(recon.internalConsistency).toHaveLength(4);
      expect(recon.shifts.length).toBe(2);
      for (const s of recon.shifts) {
        expect(s.hasSummary).toBe(true);
        expect(s.expectedCash).not.toBeNull();
      }
    });
  });
});
