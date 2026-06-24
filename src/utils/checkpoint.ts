import fs from "node:fs";
import path from "node:path";
import type { FailedDocument, ProcessedRecord } from "../types/record.js";

function readJsonFile<T>(filePath: string, label: string): T[] {
  if (!fs.existsSync(filePath)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed)) {
      console.warn(`${label}: formato inválido en ${filePath}, se ignora.`);
      return [];
    }

    return parsed as T[];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`${label}: no se pudo leer ${filePath} (${message}), se ignora.`);
    return [];
  }
}

function writeJsonFileAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmpPath, filePath);
}

export function loadProcessedRecords(filePath: string): ProcessedRecord[] {
  return readJsonFile<ProcessedRecord>(filePath, "Resultados previos");
}

export function loadFailedRecords(filePath: string): FailedDocument[] {
  return readJsonFile<FailedDocument>(filePath, "Fallidos previos");
}

export function saveProcessedRecords(
  filePath: string,
  records: ProcessedRecord[],
): void {
  if (records.length === 0) {
    return;
  }

  writeJsonFileAtomic(filePath, records);
}

export function saveFailedRecords(
  filePath: string,
  records: FailedDocument[],
): void {
  if (records.length === 0) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return;
  }

  writeJsonFileAtomic(filePath, records);
}
