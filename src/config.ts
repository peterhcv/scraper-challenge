import "dotenv/config";
import path from "node:path";

const DEFAULT_PDF_OUTPUT_DIR = path.join(
  process.cwd(),
  "sources",
  "pdf-scrapper",
);
const DEFAULT_OUTPUT_JSON_PATH = path.join(
  process.cwd(),
  "resultados_prueba.json",
);
const DEFAULT_FAILED_OUTPUT_PATH = path.join(process.cwd(), "fallidos.json");
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 1000;

export function getSearchTerm(): string {
  return process.argv.slice(2).join(" ").trim();
}

export const pdfOutputDir = path.resolve(
  process.env.PDF_OUTPUT_DIR ?? DEFAULT_PDF_OUTPUT_DIR,
);

export const outputJsonPath = path.resolve(
  process.env.OUTPUT_JSON_PATH ?? DEFAULT_OUTPUT_JSON_PATH,
);

function parseMaxDocuments(): number {
  const value = Number(process.env.MAX_DOCUMENTS);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export const maxDocuments = parseMaxDocuments();

export const failedOutputPath = path.resolve(
  process.env.FAILED_OUTPUT_PATH ?? DEFAULT_FAILED_OUTPUT_PATH,
);

export const maxRetries = Number(process.env.MAX_RETRIES) || DEFAULT_MAX_RETRIES;

export const retryBaseDelayMs =
  Number(process.env.RETRY_BASE_DELAY_MS) || DEFAULT_RETRY_BASE_DELAY_MS;
