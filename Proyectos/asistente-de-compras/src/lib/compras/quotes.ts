// Datos ficticios de demostración. Importes siempre en céntimos.
export type PricingMode = "pack" | "unit";
/** Portes: incluidos, importe confirmado o desconocido. Un vacío NUNCA es 0. */
export type Shipping = { kind: "included" } | { kind: "amount"; cents: number } | { kind: "unknown" };
export type QuoteSource = "documento de ejemplo" | "lectura IA" | "entrada manual" | "correo pegado" | "PDF local";
export type QuoteField = "supplier" | "mode" | "priceCents" | "lot" | "shipping" | "deliveryDate" | "pending";
export interface Quote {
  /** Identificador interno estable. */
  id: string;
  /** Etiqueta visible elegida por el usuario («Oferta A», «Imprenta norte»…). */
  label: string;
  supplier: string;
  product: string;
  mode: PricingMode;
  /** pack: precio por paquete; unit: precio por unidad */
  priceCents: number;
  /** pack: unidades por paquete; unit: múltiplo mínimo de pedido */
  lot: number;
  shipping: Shipping;
  deliveryDate: string; // YYYY-MM-DD
  pending: boolean;
  /** Procedencia de los datos y campos cambiados a mano respecto a ella. */
  source: QuoteSource;
  /** El usuario confirma que la oferta es del mismo artículo y especificación. */
  sameItem: boolean;
  /** Documento de procedencia; docText vacío si no se ha transcrito (p. ej. un PDF local). */
  docLabel: string;
  docText: string;
  edited: QuoteField[];
  /** Contradicción entre la lectura y el documento sobre el tipo de precio; mientras exista la oferta no es elegible. */
  pricingDoubt?: string;
  /** Artículo tal como lo nombra el documento leído (solo informativo, para confirmar equivalencia). */
  readProduct?: string;
}
export const PRODUCT = "Caja de cartón 30×20×15 cm";
export const DEFAULT_QUANTITY = 60;
export const ALT_QUANTITY = 72;
/** Fecha límite exclusiva: «antes del viernes 4 de diciembre de 2026». */
export const DEFAULT_DEADLINE = "2026-12-04";

export const SAMPLE_EMAIL_B = `De: ventas@cartonajes-anaga.example
Asunto: Presupuesto cajas 30x20x15

Hola:
Le confirmamos precio para la caja de cartón 30×20×15 cm.
Precio: 4,50 € por unidad.
Pedido en múltiplos de 12 unidades.
Portes incluidos.
Entrega: miércoles 2 de diciembre de 2026.

Un saludo,
Cartonajes Anaga (empresa ficticia de demostración)`;

export const SAMPLE_PDF_A_TEXT = `PRESUPUESTO Nº A-2026-118 — Embalajes Teide S.L. (empresa ficticia)
Artículo: Caja de cartón 30×20×15 cm
Precio: 100,80 € por paquete de 24 unidades
Portes: 18,00 € por pedido
Entrega prevista: jueves 3 de diciembre de 2026`;

export const SAMPLE_QUOTES: Quote[] = [
  { id: "A", label: "Oferta A", supplier: "Embalajes Teide", product: PRODUCT, mode: "pack", priceCents: 10080, lot: 24, shipping: { kind: "amount", cents: 1800 }, deliveryDate: "2026-12-03", pending: false, source: "documento de ejemplo", edited: [], sameItem: true, docLabel: "PDF presupuesto-A.pdf", docText: SAMPLE_PDF_A_TEXT },
  { id: "B", label: "Oferta B", supplier: "Cartonajes Anaga", product: PRODUCT, mode: "unit", priceCents: 450, lot: 12, shipping: { kind: "included" }, deliveryDate: "2026-12-02", pending: false, source: "documento de ejemplo", edited: [], sameItem: true, docLabel: "correo correo-B.txt", docText: SAMPLE_EMAIL_B },
];


/** Oferta vacía para una comparación propia: nada se hereda del ejemplo. */
export function blankQuote(id: string, label: string, product: string): Quote {
  return { id, label, supplier: "", product, mode: "unit", priceCents: Number.NaN, lot: 1, shipping: { kind: "unknown" }, deliveryDate: "", pending: false, source: "entrada manual", sameItem: false, docLabel: "entrada manual", docText: "", edited: [] };
}
