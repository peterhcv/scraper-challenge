import type { AnyNode } from "domhandler";
import * as cheerio from "cheerio";
import type { ModalFields, SearchResultItem } from "../types/record.js";

const MODAL_LABEL_MAP: Record<string, keyof ModalFields> = {
  "fecha de la resolución": "fechaResolucion",
  "tipo de resolución": "tipoResolucion",
  "fallo/sentido de la resolución": "falloSentido",
  "jueces supremos": "juecesSupremos",
  ponente: "ponente",
  dirimente: "dirimente",
  discordia: "discordia",
  "voto concordado": "votoConcordado",
  "fundamentos adicionales": "fundamentosAdicionales",
  sumilla: "sumilla",
  "norma de derecho interno": "normaDI",
  "jurisprudencia nacional/acuerdo plenario": "jurisprudenciaNacional",
  "norma de derecho internacional": "normaDerechoInternacional",
  "organismo emisor de jursiprudencia internacional": "organismoEmisorJI",
  "palabras clave": "palabras",
  relevante: "relevante",
  vinculante: "vinculante",
  "fecha de publicación en el peruano": "fechaPublicacionPeruano",
  sala: "sala",
  "distrito judicial de procedencia": "distritoJudicial",
  especialidad: "especialidad",
  "materia de la causa": "materiaCausa",
  "pretensión/delito": "pretensiones",
  "régimen procesal": "regimenProcesal",
  "tipo de proceso": "tipoProceso",
  "n° de expediente de la sala superior": "expedienteSalaSuperior",
  "fecha de demanda": "fechaDemanda",
  "fecha de calificación": "fechaCalificacion",
  "organo jurisdiccional de procedencia": "organoJurisdiccionalProcedencia",
  fallo: "falloProcedencia",
  "expediente de procedencia": "expedienteProcedencia",
  "fecha de resolución de procedencia": "fechaResolucionProcedencia",
  "organo jurisdiccional de origen": "organoJurisdiccionalOrigen",
  "fallo de origen": "falloOrigen",
  "tipo de resolución de origen": "tipoResolucionOrigen",
  "expediente de origen": "expedienteOrigen",
  "fecha de resolución de origen": "fechaResolucionOrigen",
  "fecha de denuncia de origen": "fechaDenunciaOrigen",
};

function normalizeModalLabel(label: string): string {
  return label
    .replace(/^\*+\s*/, "")
    .replace(/:\s*$/, "")
    .trim()
    .toLowerCase();
}

function resolveModalFieldKey(
  label: string,
  panelHeading: string,
): keyof ModalFields | undefined {
  const normalized = normalizeModalLabel(label);
  const direct = MODAL_LABEL_MAP[normalized];
  if (direct) {
    if (normalized === "tipo de resolución") {
      if (panelHeading.includes("PROCEDENCIA")) {
        if (label.toLowerCase().includes("origen")) {
          return "tipoResolucionOrigen";
        }
        return "tipoResolucionProcedencia";
      }
      return "tipoResolucion";
    }
    if (normalized === "fallo") {
      return panelHeading.includes("PROCEDENCIA")
        ? "falloProcedencia"
        : undefined;
    }
    return direct;
  }
  return undefined;
}

function decodeJsString(value: string): string {
  return value.replace(/\\u002D/gi, "-").replace(/\\\//g, "/");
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
    params[m[1]] = decodeJsString(m[2]);
  }
  return params;
}

function parseRichFacesParams(onclick: string | undefined): Record<string, string> {
  if (!onclick) return {};
  const normalized = onclick.replace(/\\"/g, '"');
  const key = '"parameters":';
  const idx = normalized.indexOf(key);
  if (idx === -1) return {};

  const start = normalized.indexOf("{", idx + key.length);
  if (start === -1) return {};

  let depth = 0;
  for (let i = start; i < normalized.length; i++) {
    if (normalized[i] === "{") depth++;
    if (normalized[i] === "}") {
      depth--;
      if (depth === 0) {
        const json = normalized.slice(start, i + 1);
        try {
          const parsed = JSON.parse(json) as Record<string, string>;
          const params: Record<string, string> = {};
          for (const [paramKey, value] of Object.entries(parsed)) {
            params[paramKey] = decodeJsString(String(value));
          }
          return params;
        } catch {
          return {};
        }
      }
    }
  }

  return {};
}

function parseRowParams(onclick: string | undefined): Record<string, string> {
  if (!onclick) return {};
  if (onclick.includes("RichFaces.ajax")) {
    return parseRichFacesParams(onclick);
  }
  return parseMojarraParams(onclick);
}

function findDynamicButtonId(
  $el: cheerio.Cheerio<AnyNode>,
  params: Record<string, string>,
): string {
  const fromAttr = $el.attr("id") ?? $el.attr("name") ?? "";
  if (fromAttr.includes(":repeat:")) {
    return fromAttr;
  }

  for (const key of Object.keys(params)) {
    if (key.includes(":repeat:") && key.includes(":j_idt")) {
      return key;
    }
  }
  return "";
}

function extractNroexp($el: cheerio.Cheerio<AnyNode>): string {
  const container = $el.closest("tr, .rf-dg-row, [class*='resultado'], div");
  const text = container.text();
  const match = text.match(/\d{1,7}-\d{4}/);
  if (match) return match[0];

  const hidden = container.find('input[name*="nroexp"], input[name*="expediente"]');
  return hidden.first().attr("value")?.trim() ?? "";
}

export function extractViewState(html: string): string {
  const $ = cheerio.load(html);
  const viewState = String(
    $('input[name="javax.faces.ViewState"]').val() ?? "",
  );

  if (!viewState) {
    throw new Error("ViewState vacío en la página de resultados");
  }

  return viewState;
}

export function extractPaginationInfo(html: string): {
  activePage: number;
  hasNext: boolean;
} {
  const $ = cheerio.load(html);
  const activePage = Number($(".rf-ds-act").first().text().trim()) || 1;

  const nextBtn = $(".rf-ds-btn-next").first();
  let hasNext = nextBtn.length > 0 && nextBtn.is("a");

  if (!hasNext) {
    $(".rf-ds-nmb-btn").each((_, el) => {
      const pageNumber = Number($(el).text().trim());
      if (Number.isFinite(pageNumber) && pageNumber > activePage) {
        hasNext = true;
        return false;
      }
    });
  }

  return { activePage, hasNext };
}

/** Extrae las filas de resultados de búsqueda desde el HTML de la tabla. */
export function parseSearchResults(html: string): SearchResultItem[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const results: SearchResultItem[] = [];

  $('[onclick*="uuid"]').each((_, el) => {
    const $el = $(el);
    const onclick = $el.attr("onclick");
    if (
      !onclick?.includes("uuid") ||
      (!onclick.includes("RichFaces.ajax") &&
        !onclick.includes("mojarra.jsfcljs"))
    ) {
      return;
    }

    const params = parseRowParams(onclick);
    const uuid = params.uuid?.replace(/\\u002D/gi, "-");
    if (!uuid || seen.has(uuid)) return;

    const dynamicButtonId = findDynamicButtonId($el, params);
    if (!dynamicButtonId) return;

    const nroexp = params.nroexp || extractNroexp($el) || "";

    const item: SearchResultItem = {
      uuid,
      nroexp,
      dynamicButtonId,
      ...params,
    };

    seen.add(uuid);
    results.push(item);
  });

  return results;
}

/** Extrae los campos del modal de detalle de una resolución. */
export function extractModalFields(modalHtml: string): ModalFields {
  const $ = cheerio.load(modalHtml);
  const scopeSelector =
    $("#formBuscador\\:popupResolucion_content").length > 0
      ? "#formBuscador\\:popupResolucion_content"
      : $(".rf-pp-cnt").length > 0
        ? ".rf-pp-cnt"
        : "body";

  const fields: ModalFields = {};

  $(`${scopeSelector} .panel`).each((_, panel) => {
    const $panel = $(panel);
    const panelHeading = $panel.find(".panel-heading").text().trim().toUpperCase();

    $panel.find(".panel-body .row.marginb div.txtbold").each((_, labelEl) => {
      const $label = $(labelEl);
      const labelText = $label.text().trim();
      if (!labelText || labelText.toLowerCase().includes("archivo de la resolución")) {
        return;
      }

      const fieldKey = resolveModalFieldKey(labelText, panelHeading);
      if (!fieldKey) return;

      const $valueDiv = $label.next("div.marginb2, div.col-sm-6.marginb2");
      const value = $valueDiv.find("span.data").first().text().trim();
      if (!value) return;

      fields[fieldKey] = value;
    });
  });

  return fields;
}
