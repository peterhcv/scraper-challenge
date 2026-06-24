export interface SearchResultRow {
  uuid: string;
  nroexp: string;
  [key: string]: string | undefined;
}

export interface SearchResultItem extends SearchResultRow {
  dynamicButtonId: string;
}

export interface ModalFields {
  fechaResolucion?: string;
  tipoResolucion?: string;
  falloSentido?: string;
  juecesSupremos?: string;
  ponente?: string;
  dirimente?: string;
  discordia?: string;
  votoConcordado?: string;
  fundamentosAdicionales?: string;
  sumilla?: string;
  normaDI?: string;
  jurisprudenciaNacional?: string;
  normaDerechoInternacional?: string;
  organismoEmisorJI?: string;
  palabras?: string;
  relevante?: string;
  vinculante?: string;
  fechaPublicacionPeruano?: string;
  sala?: string;
  distritoJudicial?: string;
  especialidad?: string;
  materiaCausa?: string;
  pretensiones?: string;
  regimenProcesal?: string;
  tipoProceso?: string;
  expedienteSalaSuperior?: string;
  fechaDemanda?: string;
  fechaCalificacion?: string;
  organoJurisdiccionalProcedencia?: string;
  falloProcedencia?: string;
  tipoResolucionProcedencia?: string;
  expedienteProcedencia?: string;
  fechaResolucionProcedencia?: string;
  organoJurisdiccionalOrigen?: string;
  falloOrigen?: string;
  tipoResolucionOrigen?: string;
  expedienteOrigen?: string;
  fechaResolucionOrigen?: string;
  fechaDenunciaOrigen?: string;
}

export interface ProcessedRecord extends SearchResultItem, ModalFields {
  pdfPath?: string;
}

export interface SessionInfo {
  cookie: string;
  viewState: string;
  initialHtml: string;
}

export interface ResultsPage {
  html: string;
  viewState: string;
  activePage: number;
  hasNext: boolean;
}

export interface ModalDetailsResult {
  html: string;
  viewState?: string;
}

export interface FailedDocument {
  uuid: string;
  nroexp: string;
  dynamicButtonId: string;
  motivo: string;
  intentos: number;
  fechaFallo: string;
}
