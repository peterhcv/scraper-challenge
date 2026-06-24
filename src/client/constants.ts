export const URL_INICIO =
  "https://jurisprudencia.pj.gob.pe/jurisprudenciaweb/faces/page/inicio.xhtml";

export const URL_RESULTADO =
  "https://jurisprudencia.pj.gob.pe/jurisprudenciaweb/faces/page/resultado.xhtml";

export const URL_DESCARGA_PDF =
  "https://jurisprudencia.pj.gob.pe/jurisprudenciaweb/ServletDescarga";

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export const INICIO_HEADERS = {
  "User-Agent": USER_AGENT,
  Referer: URL_INICIO,
};

export const REQUEST_HEADERS = {
  "User-Agent": USER_AGENT,
  Referer: URL_RESULTADO,
};
