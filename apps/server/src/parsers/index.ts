import path from 'node:path';
import { CanonicalHubFile } from '../canonical/types.js';
import { parseXmlV2 } from './xmlV2Parser.js';
import { parseJsonV3 } from './jsonV3Parser.js';

export type SupportedFileType = 'TLOG' | 'SHIFT' | 'EOD' | 'PRICELIST' | 'ACK' | 'REJ';

const SUPPORTED_PATTERNS: Array<{ type: SupportedFileType; regex: RegExp }> = [
  { type: 'TLOG', regex: /^TLOG_[A-Za-z0-9]+_[\w-]+\.(xml|json)$/i },
  { type: 'SHIFT', regex: /^SHIFT_[A-Za-z0-9]+_\d{8}_\d+\.(xml|json)$/i },
  { type: 'EOD', regex: /^EOD_[A-Za-z0-9]+_\d{8}\.(xml|json)$/i },
  { type: 'PRICELIST', regex: /^PRICELIST_[A-Za-z0-9]+\.xml$/i },
  { type: 'ACK', regex: /^ACK_[A-Za-z0-9]+_[\w-]+\.xml$/i },
  { type: 'REJ', regex: /^REJ_[A-Za-z0-9]+_[\w-]+\.xml$/i },
];

export function detectFileType(filename: string): SupportedFileType | null {
  const base = path.basename(filename);
  for (const entry of SUPPORTED_PATTERNS) {
    if (entry.regex.test(base)) {
      return entry.type;
    }
  }
  return null;
}

export function parseHubFile(filename: string, content: string): CanonicalHubFile {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.xml') {
    return parseXmlV2(content);
  }
  if (ext === '.json') {
    return parseJsonV3(content);
  }
  throw new Error(`Unsupported file extension "${ext}" for file "${filename}"`);
}
