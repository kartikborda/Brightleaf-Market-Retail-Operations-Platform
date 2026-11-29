import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseHubFile, detectFileType } from '../src/parsers/index.js';

const OUTBOX_DIR = path.resolve(__dirname, '../../../data_package/outbox');

function readSample(name: string): string {
  return fs.readFileSync(path.join(OUTBOX_DIR, name), 'utf8');
}

describe('Hub File Parsers (XML v2 & JSON v3)', () => {
  it('detects supported file types and ignores .tmp files', () => {
    expect(detectFileType('TLOG_BL01_000001.xml')).toBe('TLOG');
    expect(detectFileType('TLOG_BL02_000052-1.xml')).toBe('TLOG');
    expect(detectFileType('SHIFT_BL01_20261001_1.xml')).toBe('SHIFT');
    expect(detectFileType('EOD_BL01_20261010.json')).toBe('EOD');
    expect(detectFileType('PRICELIST_BL01.xml')).toBe('PRICELIST');
    expect(detectFileType('ACK_BL01_CHG-20261008-0001.xml')).toBe('ACK');
    expect(detectFileType('REJ_BL01_CHG-20261009-0001.xml')).toBe('REJ');
    expect(detectFileType('CHG-20261020-0001.xml.tmp')).toBeNull();
    expect(detectFileType('.keep')).toBeNull();
  });

  it('parses XML v2 TLOG batch into canonical model', () => {
    const parsed = parseHubFile('TLOG_BL01_000001.xml', readSample('TLOG_BL01_000001.xml'));
    expect(parsed.kind).toBe('TLOG');
    if (parsed.kind !== 'TLOG') return;

    expect(parsed.storeId).toBe('BL01');
    expect(parsed.batchSeq).toBe(1);
    expect(parsed.businessDate.toISOString().slice(0, 10)).toBe('2026-10-01');
    expect(parsed.transactions.length).toBe(40);

    const tx1 = parsed.transactions[0];
    expect(tx1.seq).toBe(100001);
    expect(tx1.type).toBe('SALE');
    expect(tx1.status).toBe('COMPLETED');
    expect(tx1.netAmount.toFixed(2)).toBe('3.75');
    expect(tx1.taxAmount.toFixed(2)).toBe('0.36');
    expect(tx1.grandTotal.toFixed(2)).toBe('4.11');
  });

  it('parses XML v2 cancelled cash drop correctly', () => {
    const parsed = parseHubFile('TLOG_BL01_000013.xml', readSample('TLOG_BL01_000013.xml'));
    expect(parsed.kind).toBe('TLOG');
    if (parsed.kind !== 'TLOG') return;

    const dropTx = parsed.transactions.find((t) => t.seq === 100372);
    expect(dropTx).toBeDefined();
    expect(dropTx?.type).toBe('CASH_DROP');
    expect(dropTx?.cashDrop?.status).toBe('CANCELLED');
    expect(dropTx?.cashDrop?.amount.toFixed(2)).toBe('0.00');
  });

  it('parses JSON v3 TLOG batch into identical canonical model', () => {
    const parsed = parseHubFile('TLOG_BL01_000066.json', readSample('TLOG_BL01_000066.json'));
    expect(parsed.kind).toBe('TLOG');
    if (parsed.kind !== 'TLOG') return;

    expect(parsed.storeId).toBe('BL01');
    expect(parsed.batchSeq).toBe(66);
    expect(parsed.businessDate.toISOString().slice(0, 10)).toBe('2026-10-10');
    expect(parsed.transactions.length).toBe(48);

    const tx1 = parsed.transactions[0];
    expect(tx1.seq).toBe(102050);
    expect(tx1.type).toBe('SALE');
    expect(tx1.itemLines[0].departmentCode).toBe('13'); // normalized from "013"
    expect(tx1.itemLines[0].amount.toFixed(2)).toBe('9.25');
    expect(tx1.grandTotal.toFixed(2)).toBe('14.44');

    const refundTx = parsed.transactions.find((t) => t.seq === 102075);
    expect(refundTx?.type).toBe('REFUND');
    expect(refundTx?.originalSeq).toBe(101993);
    expect(refundTx?.netAmount.toFixed(2)).toBe('-3.75');
  });

  it('parses JSON v3 giftcard load line correctly', () => {
    const parsed = parseHubFile('TLOG_BL01_000068.json', readSample('TLOG_BL01_000068.json'));
    expect(parsed.kind).toBe('TLOG');
    if (parsed.kind !== 'TLOG') return;

    const gcTx = parsed.transactions.find((t) => t.seq === 102119);
    expect(gcTx).toBeDefined();
    expect(gcTx?.giftCardLines).toHaveLength(1);
    expect(gcTx?.giftCardLines[0].amount.toFixed(2)).toBe('100.00');
    expect(gcTx?.giftCardLoads.toFixed(2)).toBe('100.00');
  });

  it('parses XML v2 and JSON v3 EOD and SHIFT summaries', () => {
    const eodXml = parseHubFile('EOD_BL01_20261001.xml', readSample('EOD_BL01_20261001.xml'));
    expect(eodXml.kind).toBe('EOD');
    if (eodXml.kind === 'EOD') {
      expect(eodXml.reportedGrandTotal.toFixed(2)).toBe('2710.97');
    }

    const eodJson = parseHubFile('EOD_BL01_20261010.json', readSample('EOD_BL01_20261010.json'));
    expect(eodJson.kind).toBe('EOD');
    if (eodJson.kind === 'EOD') {
      expect(eodJson.reportedGrandTotal.toFixed(2)).toBe('3232.88');
    }

    const shiftXml = parseHubFile(
      'SHIFT_BL01_20261001_1.xml',
      readSample('SHIFT_BL01_20261001_1.xml')
    );
    expect(shiftXml.kind).toBe('SHIFT');
    if (shiftXml.kind === 'SHIFT') {
      expect(shiftXml.openingFloat.toFixed(2)).toBe('300.00');
      expect(shiftXml.countedCash.toFixed(2)).toBe('383.68');
    }

    const shiftJson = parseHubFile(
      'SHIFT_BL01_20261010_1.json',
      readSample('SHIFT_BL01_20261010_1.json')
    );
    expect(shiftJson.kind).toBe('SHIFT');
    if (shiftJson.kind === 'SHIFT') {
      expect(shiftJson.openingFloat.toFixed(2)).toBe('300.00');
      expect(shiftJson.countedCash.toFixed(2)).toBe('346.18');
    }
  });

  it('parses PRICELIST, partial ACK, and REJ XML files', () => {
    const pl = parseHubFile('PRICELIST_BL01.xml', readSample('PRICELIST_BL01.xml'));
    expect(pl.kind).toBe('PRICELIST');
    if (pl.kind === 'PRICELIST') {
      expect(pl.items.length).toBeGreaterThan(60);
      expect(pl.taxGroups).toHaveLength(3);
    }

    const ack = parseHubFile(
      'ACK_BL01_CHG-20261008-0002.xml',
      readSample('ACK_BL01_CHG-20261008-0002.xml')
    );
    expect(ack.kind).toBe('ACK');
    if (ack.kind === 'ACK') {
      expect(ack.result).toBe('PARTIAL');
      expect(ack.items).toHaveLength(3);
      expect(ack.items[0].errorCode).toBe('E312');
    }

    const rej = parseHubFile(
      'REJ_BL01_CHG-20261009-0001.xml',
      readSample('REJ_BL01_CHG-20261009-0001.xml')
    );
    expect(rej.kind).toBe('REJ');
    if (rej.kind === 'REJ') {
      expect(rej.errorCode).toBe('E410');
    }
  });

  it('rejects damaged XML and JSON files', () => {
    expect(() => parseHubFile('TLOG_BL01_999.xml', 'not xml at all')).toThrow();
    expect(() => parseHubFile('TLOG_BL01_999.json', '{ bad json')).toThrow();
    expect(() => parseHubFile('TLOG_BL01_999.json', '{"schema":"unknown/1.0"}')).toThrow();
  });

  it('parses all valid files in data_package/outbox and reports any damaged ones', () => {
    const files = fs.readdirSync(OUTBOX_DIR).filter((f) => detectFileType(f) !== null);
    const failures: Array<{ file: string; error: string }> = [];
    for (const f of files) {
      try {
        parseHubFile(f, readSample(f));
      } catch (e) {
        failures.push({ file: f, error: (e as Error).message });
      }
    }
    console.log(`Parsed ${files.length - failures.length}/${files.length} outbox files; failures:`, failures);
    expect(files.length).toBe(287);
    expect(failures.length).toBeLessThanOrEqual(2);
  });
});
