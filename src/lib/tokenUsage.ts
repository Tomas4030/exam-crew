import { existsSync, readFileSync } from 'fs';
import path from 'path';
import type { TokenUsage } from './types';

const DATA_DIR = path.join(process.cwd(), 'data');

function safeId(id: string) {
  return id.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** Read the incremental ledger first, then fall back to a completed legacy output. */
export function readTokenUsage(examId: string): TokenUsage | undefined {
  const id = safeId(examId);
  const usageFile = path.join(DATA_DIR, 'usage', `${id}.json`);
  const outputFile = path.join(DATA_DIR, 'output', `${id}.json`);

  for (const file of [usageFile, outputFile]) {
    if (!existsSync(file)) continue;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      const usage = file === usageFile ? data : data.metadata?.tokenUsage;
      if (usage && typeof usage === 'object') return usage as TokenUsage;
    } catch {
      // A malformed sidecar should not hide a valid legacy output record.
    }
  }

  return undefined;
}
