import { Decimal } from 'decimal.js';

export type TransactionType = 'SALE' | 'REFUND' | 'NO_SALE' | 'CASH_DROP';
export type TransactionStatus = 'COMPLETED' | 'CANCELLED';
export type TenderType = 'CASH' | 'CARD' | 'MOBILE' | 'GIFT' | 'ACCOUNT';

export interface CanonicalItemLine {
  lineNo: number;
  lineType: 'ITEM';
  itemCode: string | null;
  variant: string | null;
  description: string;
  departmentCode: string | null;
  quantity: Decimal;
  unitPrice: Decimal;
  amount: Decimal;
  taxGroup: string | null;
  voided: boolean;
}

export interface CanonicalGiftCardLine {
  lineNo: number;
  action: 'LOAD';
  cardLastFour: string;
  amount: Decimal;
}

export interface CanonicalTax {
  taxGroup: string;
  taxable: Decimal;
  taxAmount: Decimal;
}

export interface CanonicalTender {
  tenderType: TenderType;
  amount: Decimal;
  tendered?: Decimal;
  change?: Decimal;
  cardType?: string;
  lastFour?: string;
  authCode?: string;
  wallet?: string;
  accountId?: string;
  cardSuffix?: string;
}

export interface CanonicalCashDrop {
  envelopeNo: string;
  amount: Decimal;
  status: 'OK' | 'CANCELLED';
}

export interface CanonicalTransaction {
  seq: number;
  type: TransactionType;
  status: TransactionStatus;
  deviceId: string;
  staffId: string;
  shiftNo: number;
  startTime: Date;
  endTime: Date;
  originalSeq?: number;
  itemLines: CanonicalItemLine[];
  giftCardLines: CanonicalGiftCardLine[];
  taxes: CanonicalTax[];
  tenders: CanonicalTender[];
  cashDrop?: CanonicalCashDrop;
  netAmount: Decimal;
  taxAmount: Decimal;
  giftCardLoads: Decimal;
  grandTotal: Decimal;
}

export interface CanonicalTlogBatch {
  kind: 'TLOG';
  formatVersion: string;
  storeId: string;
  businessDate: Date; // YYYY-MM-DD UTC midnight
  batchSeq: number;
  createdAt: Date;
  recordCount: number;
  transactions: CanonicalTransaction[];
}

export interface CanonicalSummaryDepartment {
  code: string;
  name: string;
  quantity: string;
  amount: string;
}

export interface CanonicalSummaryTax {
  group: string;
  taxable: string;
  amount: string;
}

export interface CanonicalSummaryTender {
  type: string;
  count: number;
  amount: string;
}

export interface CanonicalSummaryAccountCharge {
  accountId: string;
  seq: number;
  amount: string;
}

export interface CanonicalShiftSummary {
  kind: 'SHIFT';
  formatVersion: string;
  storeId: string;
  businessDate: Date;
  shiftNo: number;
  closedAt: Date;
  openingFloat: Decimal;
  countedCash: Decimal;
  tenders: CanonicalSummaryTender[];
  giftCards: { loadCount: number; loadAmount: string };
  cashDrops: { count: number; amount: string; cancelledCount: number };
  exceptions: {
    lineVoids: number;
    lineVoidAmount: string;
    cancelledTransactions: number;
    cancelledAmount: string;
    refunds: number;
    refundAmount: string;
    noSales: number;
  };
  accountCharges: CanonicalSummaryAccountCharge[];
}

export interface CanonicalEodSummary {
  kind: 'EOD';
  formatVersion: string;
  storeId: string;
  businessDate: Date;
  closedAt: Date;
  reportedTransactions: number;
  reportedNetSales: Decimal;
  reportedTax: Decimal;
  reportedGiftCardLoads: Decimal;
  reportedGrandTotal: Decimal;
  departments: CanonicalSummaryDepartment[];
  taxes: CanonicalSummaryTax[];
  tenders: CanonicalSummaryTender[];
  giftCards: { loadCount: number; loadAmount: string };
  cashDrops: { count: number; amount: string; cancelledCount: number };
  exceptions: {
    lineVoids: number;
    lineVoidAmount: string;
    cancelledTransactions: number;
    cancelledAmount: string;
    refunds: number;
    refundAmount: string;
    noSales: number;
  };
  accountCharges: CanonicalSummaryAccountCharge[];
}

export interface CanonicalPriceList {
  kind: 'PRICELIST';
  formatVersion: string;
  storeId: string;
  exportedAt: Date;
  taxGroups: Array<{ code: string; ratePercent: Decimal; description: string }>;
  departments: Array<{ code: string; name: string; defaultTaxGroup: string; minAge: number }>;
  items: Array<{
    itemCode: string;
    variant: string;
    description: string;
    departmentCode: string;
    price: Decimal;
    taxGroup: string;
    minAge: number;
    unit: string;
    containers: number;
    active: boolean;
  }>;
}

export interface CanonicalChangeAck {
  kind: 'ACK';
  changeId: string;
  storeId: string;
  processedAt: Date;
  result: 'APPLIED' | 'PARTIAL' | 'REJECTED' | 'ALREADY_APPLIED';
  items: Array<{
    code: string;
    variant: string;
    action: string;
    result: 'APPLIED' | 'REJECTED';
    errorCode?: string;
    message?: string;
  }>;
}

export interface CanonicalChangeRej {
  kind: 'REJ';
  changeId: string;
  storeId: string;
  processedAt: Date;
  errorCode: string;
  message: string;
}

export type CanonicalHubFile =
  | CanonicalTlogBatch
  | CanonicalShiftSummary
  | CanonicalEodSummary
  | CanonicalPriceList
  | CanonicalChangeAck
  | CanonicalChangeRej;
