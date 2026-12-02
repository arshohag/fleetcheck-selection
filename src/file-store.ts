import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { StoredSelection, SelectionStore } from "./service.js";

interface SelectionFile {
  version: 1;
  records: StoredSelection[];
}

/**
 * Local JSON persistence for demos and single-process development.
 * Writes use a temporary file plus rename so a crash cannot leave partial JSON.
 * For multiple processes, use a database with a unique (company_id, quarter) constraint.
 */
export class JsonFileSelectionStore implements SelectionStore {
  private writeTail: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async get(companyId: string, quarter: string): Promise<StoredSelection | undefined> {
    const data = await this.readFileContents();
    return data.records.find((record) => record.companyId === companyId && record.quarter === quarter);
  }

  async insertIfAbsent(record: StoredSelection): Promise<{ record: StoredSelection; created: boolean }> {
    const previousWrite = this.writeTail;
    let release!: () => void;
    this.writeTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previousWrite;

    try {
      const data = await this.readFileContents();
      const existing = data.records.find(
        (item) => item.companyId === record.companyId && item.quarter === record.quarter,
      );
      if (existing) return { record: existing, created: false };

      await mkdir(dirname(this.filePath), { recursive: true });
      const next: SelectionFile = { ...data, records: [...data.records, record] };
      const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
      await writeFile(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx", mode: 0o600 });
      await rename(temporaryPath, this.filePath);
      return { record, created: true };
    } finally {
      release();
    }
  }

  private async readFileContents(): Promise<SelectionFile> {
    let content: string;
    try {
      content = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, records: [] };
      throw error;
    }

    const data: unknown = JSON.parse(content);
    if (
      typeof data !== "object" ||
      data === null ||
      (data as SelectionFile).version !== 1 ||
      !Array.isArray((data as SelectionFile).records)
    ) {
      throw new Error(`Invalid selection store file: ${this.filePath}`);
    }
    return data as SelectionFile;
  }
}
