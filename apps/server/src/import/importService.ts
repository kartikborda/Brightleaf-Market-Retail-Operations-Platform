import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  CanonicalChangeAck,
  CanonicalChangeRej,
  CanonicalEodSummary,
  CanonicalHubFile,
  CanonicalPriceList,
  CanonicalShiftSummary,
  CanonicalTlogBatch,
} from '../canonical/types.js';
import { detectFileType, parseHubFile } from '../parsers/index.js';

export interface ImportResult {
  filename: string;
  status: 'IMPORTED' | 'DUPLICATE_SKIPPED' | 'QUARANTINED' | 'IGNORED';
  recordsAccepted: number;
  recordsDuplicate: number;
  recordsFlagged: number;
  reason?: string;
}

export function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function importOutboxFile(
  prisma: PrismaClient,
  filePath: string
): Promise<ImportResult> {
  const filename = path.basename(filePath);
  const detectedType = detectFileType(filename);
  if (!detectedType) {
    return {
      filename,
      status: 'IGNORED',
      recordsAccepted: 0,
      recordsDuplicate: 0,
      recordsFlagged: 0,
    };
  }

  let content: string;
  let fileStat: fs.Stats;
  try {
    fileStat = fs.statSync(filePath);
    content = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return {
      filename,
      status: 'QUARANTINED',
      recordsAccepted: 0,
      recordsDuplicate: 0,
      recordsFlagged: 0,
      reason: `Unreadable file: ${(err as Error).message}`,
    };
  }

  const contentHash = sha256(content);

  // File-level idempotency check
  const existingFile = await prisma.processedFile.findUnique({
    where: { contentHash },
  });
  if (existingFile) {
    return {
      filename,
      status: 'DUPLICATE_SKIPPED',
      recordsAccepted: 0,
      recordsDuplicate: existingFile.recordsAccepted,
      recordsFlagged: 0,
      reason: `Duplicate of previously processed file "${existingFile.filename}"`,
    };
  }

  // Parse untrusted input
  let canonical: CanonicalHubFile;
  try {
    canonical = parseHubFile(filename, content);
  } catch (err) {
    const reason = (err as Error).message;
    await prisma.processedFile.create({
      data: {
        filename,
        fileType: detectedType,
        contentHash,
        status: 'QUARANTINED',
        fileTimestamp: fileStat.mtime,
        errors: 1,
        errorDetails: reason,
        quarantineReason: reason,
      },
    });
    return {
      filename,
      status: 'QUARANTINED',
      recordsAccepted: 0,
      recordsDuplicate: 0,
      recordsFlagged: 0,
      reason,
    };
  }

  switch (canonical.kind) {
    case 'TLOG':
      return importTlogBatch(prisma, filename, contentHash, fileStat.mtime, canonical);
    case 'SHIFT':
      return importShiftSummary(prisma, filename, contentHash, fileStat.mtime, canonical);
    case 'EOD':
      return importEodSummary(prisma, filename, contentHash, fileStat.mtime, canonical);
    case 'PRICELIST':
      return importPriceList(prisma, filename, contentHash, fileStat.mtime, canonical);
    case 'ACK':
      return importChangeAck(prisma, filename, contentHash, fileStat.mtime, canonical);
    case 'REJ':
      return importChangeRej(prisma, filename, contentHash, fileStat.mtime, canonical);
  }
}

async function importTlogBatch(
  prisma: PrismaClient,
  filename: string,
  contentHash: string,
  fileTimestamp: Date,
  batch: CanonicalTlogBatch
): Promise<ImportResult> {
  // Load reference sets to flag unknown references without dropping records
  const [devices, staffList, departments, priceItems, accounts] = await Promise.all([
    prisma.device.findMany({ where: { storeId: batch.storeId } }),
    prisma.staff.findMany({ where: { storeId: batch.storeId } }),
    prisma.department.findMany(),
    prisma.priceListItem.findMany({ where: { storeId: batch.storeId } }),
    prisma.businessAccount.findMany(),
  ]);

  const knownDevices = new Set(devices.map((d) => d.deviceId));
  const knownStaff = new Set([...staffList.map((s) => s.staffId), '0']); // '0' = unattended SCO
  const knownDepts = new Set(departments.map((d) => d.code));
  const knownItems = new Set(priceItems.map((i) => `${i.itemCode}:${i.variant}`));
  const knownAccounts = new Set(accounts.map((a) => a.accountId));

  let recordsAccepted = 0;
  let recordsDuplicate = 0;
  let recordsFlagged = 0;

  await prisma.$transaction(async (tx) => {
    const processedFile = await tx.processedFile.create({
      data: {
        filename,
        fileType: 'TLOG',
        formatVersion: batch.formatVersion,
        storeId: batch.storeId,
        contentHash,
        status: 'IMPORTED',
        fileTimestamp,
      },
    });

    for (const item of batch.transactions) {
      // Transaction-level idempotency by (storeId, seq)
      const exists = await tx.transaction.findUnique({
        where: { storeId_seq: { storeId: batch.storeId, seq: item.seq } },
        select: { id: true },
      });
      if (exists) {
        recordsDuplicate++;
        continue;
      }

      const flagReasons: string[] = [];
      if (knownDevices.size > 0 && !knownDevices.has(item.deviceId)) {
        flagReasons.push(`Unknown device "${item.deviceId}"`);
      }
      if (knownStaff.size > 1 && !knownStaff.has(item.staffId)) {
        flagReasons.push(`Unknown staff "${item.staffId}"`);
      }

      const lineCreates = item.itemLines.map((l) => {
        let lineFlagged = false;
        let lineFlagReason: string | null = null;
        if (knownDepts.size > 0 && l.departmentCode && !knownDepts.has(l.departmentCode)) {
          lineFlagged = true;
          lineFlagReason = `Unknown department "${l.departmentCode}"`;
          flagReasons.push(lineFlagReason);
        }
        if (
          knownItems.size > 0 &&
          l.itemCode &&
          !knownItems.has(`${l.itemCode}:${l.variant ?? '000'}`)
        ) {
          lineFlagged = true;
          lineFlagReason = `Unknown item "${l.itemCode}:${l.variant ?? '000'}"`;
          flagReasons.push(lineFlagReason);
        } else if (!l.itemCode) {
          lineFlagged = true;
          lineFlagReason = `Open department / missing itemCode`;
          flagReasons.push(lineFlagReason);
        }
        return {
          lineNo: l.lineNo,
          lineType: l.lineType,
          itemCode: l.itemCode,
          variant: l.variant,
          description: l.description,
          departmentCode: l.departmentCode,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          amount: l.amount,
          taxGroup: l.taxGroup,
          voided: l.voided,
          flagged: lineFlagged,
          flagReason: lineFlagReason,
        };
      });

      for (const td of item.tenders) {
        if (td.tenderType === 'ACCOUNT' && td.accountId && !knownAccounts.has(td.accountId)) {
          flagReasons.push(`Unknown business account "${td.accountId}"`);
        }
      }

      const flagged = flagReasons.length > 0;
      if (flagged) recordsFlagged++;

      const createdTx = await tx.transaction.create({
        data: {
          storeId: batch.storeId,
          seq: item.seq,
          type: item.type,
          status: item.status,
          deviceId: item.deviceId,
          staffId: item.staffId,
          shiftNo: item.shiftNo,
          businessDate: batch.businessDate,
          startTime: item.startTime,
          endTime: item.endTime,
          originalSeq: item.originalSeq,
          netAmount: item.netAmount,
          taxAmount: item.taxAmount,
          giftCardLoads: item.giftCardLoads,
          grandTotal: item.grandTotal,
          flagged,
          flagReasons: flagged ? flagReasons : undefined,
          processedFileId: processedFile.id,
          lines: { create: lineCreates },
          tenders: {
            create: item.tenders.map((td) => ({
              tenderType: td.tenderType,
              amount: td.amount,
              tendered: td.tendered,
              change: td.change,
              cardType: td.cardType,
              lastFour: td.lastFour,
              authCode: td.authCode,
              wallet: td.wallet,
              accountId: td.accountId,
              cardSuffix: td.cardSuffix,
            })),
          },
          taxes: {
            create: item.taxes.map((t) => ({
              taxGroup: t.taxGroup,
              taxable: t.taxable,
              taxAmount: t.taxAmount,
            })),
          },
          giftCardActivity: {
            create: item.giftCardLines.map((gc) => ({
              lineNo: gc.lineNo,
              action: gc.action,
              cardLastFour: gc.cardLastFour,
              amount: gc.amount,
            })),
          },
          cashDrop: item.cashDrop
            ? {
                create: {
                  envelopeNo: item.cashDrop.envelopeNo,
                  amount: item.cashDrop.amount,
                  status: item.cashDrop.status,
                },
              }
            : undefined,
        },
      });

      // Record business account charges for completed transactions
      if (item.status === 'COMPLETED') {
        for (const td of item.tenders) {
          if (td.tenderType === 'ACCOUNT' && td.accountId && knownAccounts.has(td.accountId)) {
            await tx.accountCharge.upsert({
              where: {
                storeId_transactionSeq_accountId: {
                  storeId: batch.storeId,
                  transactionSeq: createdTx.seq,
                  accountId: td.accountId,
                },
              },
              create: {
                accountId: td.accountId,
                storeId: batch.storeId,
                transactionSeq: createdTx.seq,
                amount: td.amount,
                businessDate: batch.businessDate,
              },
              update: {},
            });
          }
        }
      }

      recordsAccepted++;
    }

    await tx.processedFile.update({
      where: { id: processedFile.id },
      data: { recordsAccepted, recordsDuplicate, recordsFlagged },
    });
  });

  return {
    filename,
    status: 'IMPORTED',
    recordsAccepted,
    recordsDuplicate,
    recordsFlagged,
  };
}

async function importShiftSummary(
  prisma: PrismaClient,
  filename: string,
  contentHash: string,
  fileTimestamp: Date,
  shift: CanonicalShiftSummary
): Promise<ImportResult> {
  await prisma.$transaction(async (tx) => {
    const pf = await tx.processedFile.create({
      data: {
        filename,
        fileType: 'SHIFT',
        formatVersion: shift.formatVersion,
        storeId: shift.storeId,
        contentHash,
        status: 'IMPORTED',
        fileTimestamp,
        recordsAccepted: 1,
      },
    });

    await tx.shiftSummary.upsert({
      where: {
        storeId_businessDate_shiftNo: {
          storeId: shift.storeId,
          businessDate: shift.businessDate,
          shiftNo: shift.shiftNo,
        },
      },
      create: {
        storeId: shift.storeId,
        businessDate: shift.businessDate,
        shiftNo: shift.shiftNo,
        closedAt: shift.closedAt,
        openingFloat: shift.openingFloat,
        countedCash: shift.countedCash,
        tenders: shift.tenders as unknown as Prisma.InputJsonValue,
        giftCards: shift.giftCards as unknown as Prisma.InputJsonValue,
        cashDrops: shift.cashDrops as unknown as Prisma.InputJsonValue,
        exceptions: shift.exceptions as unknown as Prisma.InputJsonValue,
        accountCharges: shift.accountCharges as unknown as Prisma.InputJsonValue,
        processedFileId: pf.id,
      },
      update: {
        closedAt: shift.closedAt,
        openingFloat: shift.openingFloat,
        countedCash: shift.countedCash,
        tenders: shift.tenders as unknown as Prisma.InputJsonValue,
        giftCards: shift.giftCards as unknown as Prisma.InputJsonValue,
        cashDrops: shift.cashDrops as unknown as Prisma.InputJsonValue,
        exceptions: shift.exceptions as unknown as Prisma.InputJsonValue,
        accountCharges: shift.accountCharges as unknown as Prisma.InputJsonValue,
        processedFileId: pf.id,
      },
    });
  });

  return {
    filename,
    status: 'IMPORTED',
    recordsAccepted: 1,
    recordsDuplicate: 0,
    recordsFlagged: 0,
  };
}

async function importEodSummary(
  prisma: PrismaClient,
  filename: string,
  contentHash: string,
  fileTimestamp: Date,
  eod: CanonicalEodSummary
): Promise<ImportResult> {
  await prisma.$transaction(async (tx) => {
    const pf = await tx.processedFile.create({
      data: {
        filename,
        fileType: 'EOD',
        formatVersion: eod.formatVersion,
        storeId: eod.storeId,
        contentHash,
        status: 'IMPORTED',
        fileTimestamp,
        recordsAccepted: 1,
      },
    });

    await tx.eodSummary.upsert({
      where: {
        storeId_businessDate: {
          storeId: eod.storeId,
          businessDate: eod.businessDate,
        },
      },
      create: {
        storeId: eod.storeId,
        businessDate: eod.businessDate,
        closedAt: eod.closedAt,
        reportedTransactions: eod.reportedTransactions,
        reportedNetSales: eod.reportedNetSales,
        reportedTax: eod.reportedTax,
        reportedGiftCardLoads: eod.reportedGiftCardLoads,
        reportedGrandTotal: eod.reportedGrandTotal,
        departments: eod.departments as unknown as Prisma.InputJsonValue,
        taxes: eod.taxes as unknown as Prisma.InputJsonValue,
        tenders: eod.tenders as unknown as Prisma.InputJsonValue,
        giftCards: eod.giftCards as unknown as Prisma.InputJsonValue,
        cashDrops: eod.cashDrops as unknown as Prisma.InputJsonValue,
        exceptions: eod.exceptions as unknown as Prisma.InputJsonValue,
        accountCharges: eod.accountCharges as unknown as Prisma.InputJsonValue,
        processedFileId: pf.id,
      },
      update: {
        closedAt: eod.closedAt,
        reportedTransactions: eod.reportedTransactions,
        reportedNetSales: eod.reportedNetSales,
        reportedTax: eod.reportedTax,
        reportedGiftCardLoads: eod.reportedGiftCardLoads,
        reportedGrandTotal: eod.reportedGrandTotal,
        departments: eod.departments as unknown as Prisma.InputJsonValue,
        taxes: eod.taxes as unknown as Prisma.InputJsonValue,
        tenders: eod.tenders as unknown as Prisma.InputJsonValue,
        giftCards: eod.giftCards as unknown as Prisma.InputJsonValue,
        cashDrops: eod.cashDrops as unknown as Prisma.InputJsonValue,
        exceptions: eod.exceptions as unknown as Prisma.InputJsonValue,
        accountCharges: eod.accountCharges as unknown as Prisma.InputJsonValue,
        processedFileId: pf.id,
      },
    });
  });

  return {
    filename,
    status: 'IMPORTED',
    recordsAccepted: 1,
    recordsDuplicate: 0,
    recordsFlagged: 0,
  };
}

async function importPriceList(
  prisma: PrismaClient,
  filename: string,
  contentHash: string,
  fileTimestamp: Date,
  pl: CanonicalPriceList
): Promise<ImportResult> {
  await prisma.$transaction(async (tx) => {
    await tx.processedFile.create({
      data: {
        filename,
        fileType: 'PRICELIST',
        formatVersion: pl.formatVersion,
        storeId: pl.storeId,
        contentHash,
        status: 'IMPORTED',
        fileTimestamp,
        recordsAccepted: pl.items.length,
      },
    });

    for (const tg of pl.taxGroups) {
      await tx.taxGroup.upsert({
        where: { code: tg.code },
        create: tg,
        update: { ratePercent: tg.ratePercent, description: tg.description },
      });
    }

    for (const dept of pl.departments) {
      await tx.department.upsert({
        where: { code: dept.code },
        create: dept,
        update: {
          name: dept.name,
          defaultTaxGroup: dept.defaultTaxGroup,
          minAge: dept.minAge,
        },
      });
    }

    for (const item of pl.items) {
      await tx.priceListItem.upsert({
        where: {
          storeId_itemCode_variant: {
            storeId: pl.storeId,
            itemCode: item.itemCode,
            variant: item.variant,
          },
        },
        create: { storeId: pl.storeId, ...item },
        update: {
          description: item.description,
          departmentCode: item.departmentCode,
          price: item.price,
          taxGroup: item.taxGroup,
          minAge: item.minAge,
          unit: item.unit,
          containers: item.containers,
          active: item.active,
        },
      });
    }
  });

  return {
    filename,
    status: 'IMPORTED',
    recordsAccepted: pl.items.length,
    recordsDuplicate: 0,
    recordsFlagged: 0,
  };
}

async function importChangeAck(
  prisma: PrismaClient,
  filename: string,
  contentHash: string,
  fileTimestamp: Date,
  ack: CanonicalChangeAck
): Promise<ImportResult> {
  await prisma.$transaction(async (tx) => {
    await tx.processedFile.create({
      data: {
        filename,
        fileType: 'ACK',
        storeId: ack.storeId,
        contentHash,
        status: 'IMPORTED',
        fileTimestamp,
        recordsAccepted: ack.items.length,
      },
    });

    const changeFile = await tx.changeFile.findUnique({
      where: { changeId: ack.changeId },
      include: { items: true },
    });

    if (changeFile) {
      const nextStatus =
        ack.result === 'APPLIED' || ack.result === 'ALREADY_APPLIED'
          ? 'APPLIED'
          : ack.result === 'PARTIAL'
            ? 'PARTIAL'
            : 'REJECTED';

      await tx.changeFile.update({
        where: { id: changeFile.id },
        data: {
          status: nextStatus,
          processedAt: ack.processedAt,
          overallResult: ack.result,
        },
      });

      for (const ackItem of ack.items) {
        const match = changeFile.items.find(
          (ci) => ci.itemCode === ackItem.code && ci.variant === ackItem.variant
        );
        if (match) {
          await tx.changeFileItem.update({
            where: { id: match.id },
            data: {
              result: ackItem.result,
              errorCode: ackItem.errorCode ?? null,
              errorMessage: ackItem.message ?? null,
            },
          });

          if (ackItem.result === 'APPLIED' && match.action === 'update' && match.newPrice) {
            await tx.priceListItem.updateMany({
              where: {
                storeId: ack.storeId,
                itemCode: match.itemCode,
                variant: match.variant,
              },
              data: { price: match.newPrice },
            });
          } else if (ackItem.result === 'APPLIED' && match.action === 'deactivate') {
            await tx.priceListItem.updateMany({
              where: {
                storeId: ack.storeId,
                itemCode: match.itemCode,
                variant: match.variant,
              },
              data: { active: false },
            });
          }
        }
      }
    }
  });

  return {
    filename,
    status: 'IMPORTED',
    recordsAccepted: ack.items.length,
    recordsDuplicate: 0,
    recordsFlagged: 0,
  };
}

async function importChangeRej(
  prisma: PrismaClient,
  filename: string,
  contentHash: string,
  fileTimestamp: Date,
  rej: CanonicalChangeRej
): Promise<ImportResult> {
  await prisma.$transaction(async (tx) => {
    await tx.processedFile.create({
      data: {
        filename,
        fileType: 'REJ',
        storeId: rej.storeId,
        contentHash,
        status: 'IMPORTED',
        fileTimestamp,
        recordsAccepted: 1,
      },
    });

    await tx.changeFile.updateMany({
      where: { changeId: rej.changeId },
      data: {
        status: 'REJECTED',
        processedAt: rej.processedAt,
        overallResult: 'REJECTED',
        errorCode: rej.errorCode,
        errorMessage: rej.message,
      },
    });
  });

  return {
    filename,
    status: 'IMPORTED',
    recordsAccepted: 1,
    recordsDuplicate: 0,
    recordsFlagged: 0,
  };
}
