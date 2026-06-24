import axios from "axios";
import type { AxiosResponse } from "axios";
import type { CheerioAPI } from "cheerio";
import * as cheerio from "cheerio";
import { client, jar } from "./client.js";
import {
  INICIO_HEADERS,
  REQUEST_HEADERS,
  URL_INICIO,
  URL_RESULTADO,
} from "./constants.js";
import { maxRetries, retryBaseDelayMs } from "../config.js";
import { extractPaginationInfo } from "../scraper/parser.js";
import { withExponentialBackoff } from "../utils/backoff.js";
import type {
  ModalDetailsResult,
  ResultsPage,
  SearchResultRow,
  SessionInfo,
} from "../types/record.js";

function logRetry(
  label: string,
): (attempt: number, delayMs: number, error: unknown) => void {
  return (attempt, delayMs, error) => {
    const status = axios.isAxiosError(error)
      ? String(error.response?.status ?? error.code ?? "desconocido")
      : "desconocido";
    console.warn(
      `Reintento ${attempt}/${maxRetries} en ${label} ` +
        `(status=${status}). Esperando ${Math.round(delayMs)}ms...`,
    );
  };
}

function requestWithRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  return withExponentialBackoff(fn, {
    maxRetries,
    baseDelayMs: retryBaseDelayMs,
    onRetry: logRetry(label),
  });
}

function parseMojarraParams(onclick: string | undefined): Record<string, string> {
  if (!onclick) return {};
  const match = onclick.match(/mojarra\.jsfcljs\([^,]+,\s*(\{[^}]+\})/);
  if (!match) return {};

  const normalized = match[1].replace(/\\'/g, "'");
  const params: Record<string, string> = {};
  const re = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalized)) !== null) {
    params[m[1]] = m[2];
  }
  return params;
}

function collectFormFields($: CheerioAPI, searchTerm: string): URLSearchParams {
  const payload = new URLSearchParams();
  assertFormBuscador($);
  const form = $("form#formBuscador");

  form.find("input, select, textarea").each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const $el = $(el);
    const name = $el.attr("name");
    if (!name) return;

    if (tag === "input") {
      const type = ($el.attr("type") ?? "text").toLowerCase();
      if (type === "submit" || type === "button" || type === "image") return;
      if (type === "checkbox" || type === "radio") {
        if ($el.attr("checked") !== undefined) {
          payload.set(name, $el.attr("value") ?? "on");
        }
        return;
      }
      payload.set(name, $el.attr("value") ?? "");
      return;
    }

    if (tag === "select") {
      const selected = $el.find("option[selected]").first();
      const option = selected.length ? selected : $el.find("option").first();
      payload.set(name, option.attr("value") ?? option.text().trim());
      return;
    }

    if (tag === "textarea") {
      payload.set(name, $el.text());
    }
  });

  const txtBusqueda = form
    .find('[name*="txtBusqueda"], [id*="txtBusqueda"]')
    .first();
  const txtBusquedaName = txtBusqueda.attr("name");
  if (txtBusquedaName) {
    payload.set(txtBusquedaName, searchTerm);
  } else {
    payload.set("formBuscador:txtBusqueda", searchTerm);
  }

  return payload;
}

function buildFormPayload(
  $: CheerioAPI,
  viewState: string,
  searchTerm: string,
): URLSearchParams {
  const payload = collectFormFields($, searchTerm);
  payload.set("javax.faces.ViewState", viewState);

  const searchBtn = $("form#formBuscador")
    .find('input[type="image"][src*="btn-buscar"]')
    .first();
  const mojarraParams = parseMojarraParams(searchBtn.attr("onclick"));
  for (const [key, value] of Object.entries(mojarraParams)) {
    payload.set(key, value);
  }

  if (payload.get("formBuscador:tabpanel-value") === "general") {
    payload.set("busqueda", "general");
  }

  return payload;
}

function normalizeRedirectUrl(location: string): string {
  if (location.startsWith("http://jurisprudencia.pj.gob.pe")) {
    return location.replace("http://", "https://");
  }
  if (location.startsWith("/")) {
    return new URL(location, URL_INICIO).href;
  }
  return location;
}

async function followRedirect(
  response: AxiosResponse<string>,
): Promise<AxiosResponse<string>> {
  const location = response.headers.location;
  if (!location || response.status < 300 || response.status >= 400) {
    return response;
  }

  return client.get<string>(normalizeRedirectUrl(location), {
    headers: { ...INICIO_HEADERS },
    maxRedirects: 5,
  });
}

function buildModalPayload(
  resultsHtml: string,
  viewState: string,
  dynamicButtonId: string,
  rowData: SearchResultRow,
  searchTerm: string,
): URLSearchParams {
  const $ = cheerio.load(resultsHtml);
  const payload = collectFormFields($, searchTerm);
  payload.set("formBuscador", "formBuscador");
  payload.set("javax.faces.ViewState", viewState);

  payload.set("javax.faces.partial.ajax", "true");
  payload.set("javax.faces.source", dynamicButtonId);
  payload.set("javax.faces.partial.event", "click");
  payload.set("javax.faces.partial.execute", `${dynamicButtonId} @component`);
  payload.set("javax.faces.partial.render", "@component");
  payload.set("org.richfaces.ajax.component", dynamicButtonId);
  payload.set("AJAX:EVENTS_COUNT", "1");
  payload.set(dynamicButtonId, dynamicButtonId);

  for (const [key, value] of Object.entries(rowData)) {
    if (key === "dynamicButtonId" || value === undefined) continue;
    payload.set(key, value);
  }

  return payload;
}

function throwRetryableError(message: string): never {
  const error = new Error(message);
  (error as Error & { response?: { status: number } }).response = {
    status: 503,
  };
  throw error;
}

function extractViewStateFromPartial(
  partialResponse: string,
): string | undefined {
  const $ = cheerio.load(partialResponse, { xmlMode: true });
  let viewState: string | undefined;

  $("update").each((_, el) => {
    const id = $(el).attr("id") ?? "";
    if (id.includes("ViewState")) {
      viewState = $(el).text().trim();
      return false;
    }
  });

  return viewState;
}

function extractModalUpdateHtml(partialResponse: string): string {
  const $ = cheerio.load(partialResponse, { xmlMode: true });
  const markers = ["popupResolucion_content", "DATOS DE LA RESOLUCIÓN"];

  let bestHtml = "";
  $("update").each((_, el) => {
    const content = $(el).text().trim();
    if (!content) return;
    if (markers.some((m) => content.includes(m))) {
      bestHtml = content;
      return false;
    }
    if (!bestHtml) bestHtml = content;
  });

  if (!bestHtml) {
    throwRetryableError("No se encontró contenido en la respuesta del modal");
  }

  return bestHtml;
}

function findScrollerId($: CheerioAPI): string {
  return $(".rf-ds").first().attr("id") ?? "formBuscador:data1";
}

function parsePartialResponse(partialResponse: string): {
  html: string;
  viewState?: string;
} {
  const $ = cheerio.load(partialResponse, { xmlMode: true });
  let viewState: string | undefined;
  let html = "";

  $("update").each((_, el) => {
    const id = $(el).attr("id") ?? "";
    const content = $(el).text();

    if (id.includes("ViewState")) {
      viewState = content.trim();
      return;
    }

    if (
      content.includes("uuid") ||
      content.includes("rf-dt") ||
      content.includes("rf-ds")
    ) {
      if (content.length > html.length) {
        html = content;
      }
    }
  });

  return { html, viewState };
}

function buildPagePayload(
  formBaseHtml: string,
  viewState: string,
  searchTerm: string,
  scrollerId: string,
  pageNumber: number,
): URLSearchParams {
  const $ = cheerio.load(formBaseHtml);
  const payload = collectFormFields($, searchTerm);
  payload.set("formBuscador", "formBuscador");
  payload.set("javax.faces.ViewState", viewState);

  payload.set("javax.faces.partial.ajax", "true");
  payload.set("javax.faces.source", scrollerId);
  payload.set("javax.faces.partial.event", "rich:datascroller:onscroll");
  payload.set("javax.faces.partial.execute", `${scrollerId} @component`);
  payload.set("javax.faces.partial.render", "@component");
  payload.set(`${scrollerId}:page`, String(pageNumber));
  payload.set("org.richfaces.ajax.component", scrollerId);
  payload.set(scrollerId, scrollerId);
  payload.set("AJAX:EVENTS_COUNT", "1");

  return payload;
}

/** Inicia sesión en el portal y obtiene cookie, ViewState y HTML de inicio. */
export async function initSession(): Promise<SessionInfo> {
  const getRes = await requestWithRetry("inicio de sesión", () =>
    client.get<string>(URL_INICIO, {
      headers: INICIO_HEADERS,
    }),
  );

  const $ = cheerio.load(getRes.data);
  const viewState = String(
    $('input[name="javax.faces.ViewState"]').val() ?? "",
  );

  if (!viewState) {
    throw new Error("ViewState vacío en la página de inicio");
  }

  const cookie = await jar.getCookieString(URL_INICIO);

  return { cookie, viewState, initialHtml: getRes.data };
}

/**
 * Envía el formulario de búsqueda y devuelve el HTML de la página de resultados.
 */
function isResultsHtml(html: string): boolean {
  return html.includes("uuid") && html.includes("onclick");
}

function isPageFragmentHtml(html: string): boolean {
  return html.includes("uuid") && html.includes("onclick");
}

function assertFormBuscador($: CheerioAPI): void {
  if ($("form#formBuscador").length === 0) {
    const retryableError = new Error(
      "No se encontró form#formBuscador en la página",
    );
    (retryableError as Error & { response?: { status: number } }).response = {
      status: 503,
    };
    throw retryableError;
  }
}

async function loadInicioPage(): Promise<{ html: string; viewState: string }> {
  const getRes = await client.get<string>(URL_INICIO, {
    headers: INICIO_HEADERS,
  });
  const html = getRes.data;
  const viewState = String(
    cheerio.load(html)('input[name="javax.faces.ViewState"]').val() ?? "",
  );

  if (!viewState) {
    throw new Error("ViewState vacío en la página de inicio");
  }

  return { html, viewState };
}

export async function fetchResults(
  viewState: string,
  searchTerm: string,
  initialHtml?: string,
): Promise<string> {
  let pageHtml = initialHtml;
  let pageViewState = viewState;
  let refreshPageOnNextAttempt = false;

  return requestWithRetry("búsqueda", async () => {
    if (refreshPageOnNextAttempt || !pageHtml) {
      const freshPage = await loadInicioPage();
      pageHtml = freshPage.html;
      pageViewState = freshPage.viewState;
      refreshPageOnNextAttempt = false;
    }

    const $ = cheerio.load(pageHtml);
    const payload = buildFormPayload($, pageViewState, searchTerm);

    try {
      const postRes = await followRedirect(
        await client.post<string>(URL_INICIO, payload.toString(), {
          headers: {
            ...INICIO_HEADERS,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          maxRedirects: 0,
          validateStatus: (status) => status >= 200 && status < 400,
        }),
      );

      if (!isResultsHtml(postRes.data)) {
        const emptyPageError = new Error(
          "La página de resultados llegó vacía o incompleta",
        );
        (emptyPageError as Error & { response?: { status: number } }).response =
          { status: 503 };
        throw emptyPageError;
      }

      return postRes.data;
    } catch (error) {
      pageHtml = undefined;
      refreshPageOnNextAttempt = true;
      throw error;
    }
  });
}

/**
 * Abre el modal de detalle de una resolución vía petición AJAX de JSF/RichFaces.
 * Requiere el HTML completo de resultados (con form#formBuscador), no el fragmento parcial de paginación.
 */
export async function fetchModalDetails(
  resultsHtml: string,
  viewState: string,
  dynamicButtonId: string,
  rowData: SearchResultRow,
  searchTerm: string,
): Promise<ModalDetailsResult> {
  let currentViewState = viewState;

  return requestWithRetry("detalle (modal)", async () => {
    const payload = buildModalPayload(
      resultsHtml,
      currentViewState,
      dynamicButtonId,
      rowData,
      searchTerm,
    );

    const response = await client.post<string>(
      URL_RESULTADO,
      payload.toString(),
      {
        headers: {
          ...REQUEST_HEADERS,
          "Content-Type": "application/x-www-form-urlencoded",
          "Faces-Request": "partial/ajax",
        },
      },
    );

    const html = extractModalUpdateHtml(response.data);
    const newViewState = extractViewStateFromPartial(response.data);
    if (newViewState) {
      currentViewState = newViewState;
    }

    return { html, viewState: newViewState };
  });
}

/**
 * Navega a una página de resultados usando el datascroller de RichFaces.
 * `fullResultsHtml` debe ser la página completa de resultados (con form#formBuscador),
 * no el fragmento parcial devuelto por paginaciones anteriores.
 */
export async function fetchResultsPage(
  fullResultsHtml: string,
  viewState: string,
  searchTerm: string,
  pageNumber: number,
): Promise<ResultsPage> {
  let formBaseHtml = fullResultsHtml;
  let pageViewState = viewState;
  let refreshFormOnNextAttempt = false;

  return requestWithRetry(`página ${pageNumber}`, async () => {
    if (refreshFormOnNextAttempt) {
      const refreshed = await client.get<string>(URL_RESULTADO, {
        headers: REQUEST_HEADERS,
      });
      formBaseHtml = refreshed.data;
      pageViewState = String(
        cheerio.load(formBaseHtml)('input[name="javax.faces.ViewState"]').val() ??
          "",
      );
      refreshFormOnNextAttempt = false;
    }

    const $base = cheerio.load(formBaseHtml);
    assertFormBuscador($base);
    const scrollerId = findScrollerId($base);
    const payload = buildPagePayload(
      formBaseHtml,
      pageViewState,
      searchTerm,
      scrollerId,
      pageNumber,
    );

    try {
      const response = await client.post<string>(
        URL_RESULTADO,
        payload.toString(),
        {
          headers: {
            ...REQUEST_HEADERS,
            "Content-Type": "application/x-www-form-urlencoded",
            "Faces-Request": "partial/ajax",
          },
        },
      );

      const { html, viewState: newViewState } = parsePartialResponse(
        response.data,
      );

      if (!isPageFragmentHtml(html)) {
        const emptyPageError = new Error(
          `La página ${pageNumber} llegó vacía o incompleta`,
        );
        (emptyPageError as Error & { response?: { status: number } }).response =
          { status: 503 };
        throw emptyPageError;
      }

      const currentPageMatch = response.data.match(/"currentPage":(\d+)/);
      const activePage = currentPageMatch
        ? Number(currentPageMatch[1])
        : extractPaginationInfo(html).activePage;
      const hasNext = /rf-ds-btn-next"\s+href/.test(response.data);

      return {
        html,
        viewState: newViewState ?? pageViewState,
        activePage,
        hasNext,
      };
    } catch (error) {
      refreshFormOnNextAttempt = true;
      throw error;
    }
  });
}
