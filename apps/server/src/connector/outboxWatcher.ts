import fs from 'node:fs';
import path from 'node:path';
import chokidar, { FSWatcher } from 'chokidar';
import { PrismaClient } from '@prisma/client';
import { importOutboxFile, ImportResult } from '../import/importService.js';
import { detectFileType } from '../parsers/index.js';

export class OutboxWatcher {
  private watcher: FSWatcher | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly outboxDir: string,
    private readonly onImported?: (result: ImportResult) => void
  ) {}

  /**
   * Scan existing files in outbox in modification-time order, then start watching for new files.
   * Never deletes, moves, renames, or locks files in outbox.
   */
  async start(): Promise<void> {
    if (!fs.existsSync(this.outboxDir)) {
      fs.mkdirSync(this.outboxDir, { recursive: true });
    }

    await this.scanNow();

    this.watcher = chokidar.watch(this.outboxDir, {
      ignoreInitial: true,
      depth: 0,
      awaitWriteFinish: {
        stabilityThreshold: 300,
        pollInterval: 100,
      },
    });

    this.watcher.on('add', (filePath) => {
      this.enqueue(filePath);
    });
  }

  async scanNow(): Promise<ImportResult[]> {
    const entries = fs.readdirSync(this.outboxDir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && detectFileType(e.name) !== null)
      .map((e) => {
        const fullPath = path.join(this.outboxDir, e.name);
        const stat = fs.statSync(fullPath);
        return { fullPath, mtimeMs: stat.mtimeMs };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);

    const results: ImportResult[] = [];
    for (const f of files) {
      const res = await this.enqueue(f.fullPath);
      if (res) results.push(res);
    }
    return results;
  }

  private enqueue(filePath: string): Promise<ImportResult | undefined> {
    const run = this.queue.then(async () => {
      const filename = path.basename(filePath);
      if (detectFileType(filename) === null) return undefined;
      const result = await importOutboxFile(this.prisma, filePath);
      this.onImported?.(result);
      return result;
    });

    this.queue = run.then(
      () => undefined,
      (err) => {
        console.error(`[OutboxWatcher] Error processing ${path.basename(filePath)}:`, err);
      }
    );
    return run;
  }

  async stop(): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
    await this.queue;
  }
}
