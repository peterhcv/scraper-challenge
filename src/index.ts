import fs from "node:fs";
import axios from "axios";
import {
  fetchModalDetails,
  fetchResults,
  fetchResultsPage,
  initSession,
} from "./client/api.js";
import {
  failedOutputPath,
  getSearchTerm,
  maxDocuments,
  maxRetries,
  outputJsonPath,
  pdfOutputDir,
  retryBaseDelayMs,
} from "./config.js";
import { downloadPdf } from "./scraper/downloader.js";
import {
  extractModalFields,
  extractViewState,
  parseSearchResults,
} from "./scraper/parser.js";
import type { FailedDocument, ProcessedRecord } from "./types/record.js";
import {
  loadFailedRecords,
  loadProcessedRecords,
  saveFailedRecords,
  saveProcessedRecords,
} from "./utils/checkpoint.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs(): number {
  return 2000 + Math.floor(Math.random() * 2001);
}

function ensurePdfDir(): void {
  if (!fs.existsSync(pdfOutputDir)) {
    fs.mkdirSync(pdfOutputDir, { recursive: true });
  }
}

function mergeModalFields(
  record: ProcessedRecord,
  modalFields: ReturnType<typeof extractModalFields>,
): ProcessedRecord {
  const merged = { ...record };
  for (const [key, value] of Object.entries(modalFields)) {
    if (value) {
      (merged as Record<string, string>)[key] = value;
    }
  }
  return merged;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function removeFailedRecord(
  failedRecords: FailedDocument[],
  uuid: string,
): void {
  const index = failedRecords.findIndex((record) => record.uuid === uuid);
  if (index >= 0) {
    failedRecords.splice(index, 1);
  }
}

function upsertFailedRecord(
  failedRecords: FailedDocument[],
  record: FailedDocument,
): void {
  const index = failedRecords.findIndex((item) => item.uuid === record.uuid);
  if (index >= 0) {
    failedRecords[index] = record;
  } else {
    failedRecords.push(record);
  }
}

function persistCheckpoint(
  processedRecords: ProcessedRecord[],
  failedRecords: FailedDocument[],
): void {
  saveProcessedRecords(outputJsonPath, processedRecords);
  saveFailedRecords(failedOutputPath, failedRecords);
}

function persistOutputs(
  processedRecords: ProcessedRecord[],
  failedRecords: FailedDocument[],
): void {
  if (processedRecords.length === 0 && failedRecords.length === 0) {
    return;
  }

  persistCheckpoint(processedRecords, failedRecords);

  if (processedRecords.length > 0) {
    console.log(
      `Guardados ${processedRecords.length} registros en ${outputJsonPath}`,
    );
  }

  if (failedRecords.length > 0) {
    console.warn(
      `${processedRecords.length} procesados, ${failedRecords.length} fallidos -> ${failedOutputPath}`,
    );
  }
}

/**
 * Punto de entrada: búsqueda, paginación, extracción de detalle, descarga de PDFs
 * y persistencia de resultados en JSON.
 */
async function main(): Promise<void> {
  const searchTerm = getSearchTerm();
  const processedRecords = loadProcessedRecords(outputJsonPath);
  const failedRecords = loadFailedRecords(failedOutputPath);
  const resumedUuids = new Set(processedRecords.map((record) => record.uuid));
  const seenUuids = new Set(resumedUuids);
  let attemptCount = processedRecords.length;

  console.log(
    searchTerm
      ? `Iniciando búsqueda con texto: "${searchTerm}"`
      : "Iniciando búsqueda sin texto (click en buscar)",
  );

  if (processedRecords.length > 0) {
    console.log(
      `Reanudando: ${processedRecords.length} documentos ya guardados en ${outputJsonPath}`,
    );
  }

  try {
    const { cookie, viewState, initialHtml } = await initSession();
    const html = await fetchResults(viewState, searchTerm, initialHtml);
    const viewStateResultado = extractViewState(html);
    const results = parseSearchResults(html);

    if (results.length === 0) {
      const detalle = searchTerm
        ? ` para la búsqueda: "${searchTerm}"`
        : " (búsqueda sin texto)";
      throw new Error(`No se encontraron resultados${detalle}`);
    }

    ensurePdfDir();

    const cap = maxDocuments > 0 ? maxDocuments : Infinity;
    const capLabel = maxDocuments > 0 ? String(maxDocuments) : "sin límite";
    let pageNumber = 1;
    let currentHtml = html;
    let currentViewState = viewStateResultado;

    while (attemptCount < cap) {
      const pageRecords = parseSearchResults(currentHtml);
      if (pageRecords.length === 0) break;

      console.log(`Página ${pageNumber}: ${pageRecords.length} documentos`);

      for (const record of pageRecords) {
        if (attemptCount >= cap) break;

        if (seenUuids.has(record.uuid)) {
          if (resumedUuids.has(record.uuid)) {
            console.log(
              `Omitido (ya procesado): uuid=${record.uuid}, nroexp=${record.nroexp}`,
            );
          }
          continue;
        }

        attemptCount++;
        console.log(
          `Procesando documento ${attemptCount}/${capLabel}: ` +
            `uuid=${record.uuid}, nroexp=${record.nroexp}`,
        );

        try {
          const modalResult = await fetchModalDetails(
            html,
            currentViewState,
            record.dynamicButtonId,
            record,
            searchTerm,
          );
          if (modalResult.viewState) {
            currentViewState = modalResult.viewState;
          }
          const modalFields = extractModalFields(modalResult.html);
          const pdfPath = await downloadPdf(
            record.uuid,
            record.nroexp,
            cookie,
            pdfOutputDir,
            {
              maxRetries,
              baseDelayMs: retryBaseDelayMs,
              onRetry: (attempt, delayMs, error) => {
                const status = axios.isAxiosError(error)
                  ? String(error.response?.status ?? "desconocido")
                  : "desconocido";
                console.warn(
                  `Reintento ${attempt}/${maxRetries} para uuid=${record.uuid} ` +
                    `(status=${status}). Esperando ${Math.round(delayMs)}ms...`,
                );
              },
            },
          );

          processedRecords.push(
            mergeModalFields({ ...record, pdfPath }, modalFields),
          );
          seenUuids.add(record.uuid);
          removeFailedRecord(failedRecords, record.uuid);
          persistCheckpoint(processedRecords, failedRecords);
        } catch (error) {
          const motivo = formatError(error);
          console.warn(
            `Fallo al procesar uuid=${record.uuid}, nroexp=${record.nroexp}: ${motivo}`,
          );
          upsertFailedRecord(failedRecords, {
            uuid: record.uuid,
            nroexp: record.nroexp,
            dynamicButtonId: record.dynamicButtonId,
            motivo,
            intentos: maxRetries + 1,
            fechaFallo: new Date().toISOString(),
          });
          persistCheckpoint(processedRecords, failedRecords);
        }

        await sleep(randomDelayMs());
      }

      if (attemptCount >= cap) break;

      const nextPage = pageNumber + 1;
      try {
        const next = await fetchResultsPage(
          html,
          currentViewState,
          searchTerm,
          nextPage,
        );

        if (
          next.activePage !== nextPage ||
          parseSearchResults(next.html).length === 0
        ) {
          console.log("No hay más páginas de resultados.");
          break;
        }

        pageNumber = nextPage;
        currentHtml = next.html;
        currentViewState = next.viewState;
      } catch (error) {
        console.warn(
          `Fallo al cargar página ${nextPage}: ${formatError(error)}`,
        );
        console.warn(
          "Se detiene la paginación; los documentos ya procesados se conservan.",
        );
        break;
      }

      await sleep(randomDelayMs());
    }
  } catch (error) {
    console.error("Error fatal en el scraper:", error);
    process.exitCode = 1;
  } finally {
    persistOutputs(processedRecords, failedRecords);
  }
}

main();
