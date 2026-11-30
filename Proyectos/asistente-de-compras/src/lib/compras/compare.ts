import type { Quote, Shipping } from "./quotes";

export type OfferStatus = "eligible" | "pending" | "late" | "unknown_cost" | "invalid";
export interface Evaluation {
  id: Quote["id"];
  supplier: string;
  label: string;
  status: OfferStatus;
  /** Condiciones que faltan o no son válidas. */
  missing: string[];
  reason: string;
  units: number; // unidades que se compran realmente
  surplus: number;
  lots: number;
  goodsCents: number; // subtotal conocido de mercancía
  shipping: Shipping;
  /** null cuando falta algún importe: nunca se suma un desconocido como 0. */
  totalCents: number | null;
  deliveryDate: string;
}
export interface Recommendation {
  winner: Evaluation;
  runnerUp: Evaluation | null;
  /** Solo con dos o más ofertas elegibles. */
  savingsCents: number | null;
  reason: string;
}
export interface Comparison {
  quantity: number;
  deadline: string;
  evaluations: Evaluation[];
  winner: Evaluation | null;
  recommendation: Recommendation | null;
  tieBreak: string | null;
  noOfferReason: string | null;
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const posInt = (n: number) => Number.isInteger(n) && n > 0;

export const euros = (cents: number) => `${(cents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true })} €`;

/** Texto en euros → céntimos. Vacío → null (desconocido); texto no numérico → NaN. */
export function parseEuros(v: string): number | null {
  const t = v.trim().replace(/\s|€/g, "");
  if (t === "") return null;
  if (!/^\d+([.,]\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t.replace(",", ".")) * 100);
}
/** Estado de portes desde el campo de importe: vacío = desconocido, nunca 0. */
export function shippingFromInput(v: string): Shipping {
  const c = parseEuros(v);
  return c === null ? { kind: "unknown" } : { kind: "amount", cents: c };
}
export function shippingLabel(s: Shipping): string {
  return s.kind === "included" ? "portes incluidos" : s.kind === "amount" ? `portes ${euros(s.cents)}` : "portes desconocidos";
}

/** Condiciones imprescindibles para evaluar una oferta (los portes desconocidos se tratan aparte). */
export function missingConditions(q: Quote): string[] {
  const m: string[] = [];
  if (!q.supplier.trim()) m.push("nombre del proveedor");
  if (!q.sameItem) m.push("confirmar que es el mismo artículo y especificación");
  if (!posInt(q.priceCents)) m.push("precio");
  if (!posInt(q.lot)) m.push(q.mode === "pack" ? "unidades por paquete" : "múltiplo de pedido");
  if (q.shipping.kind === "amount" && !(Number.isInteger(q.shipping.cents) && q.shipping.cents >= 0)) m.push("importe de portes");
  if (!isDate(q.deliveryDate)) m.push("fecha de entrega");
  if (q.pricingDoubt) m.push("aclarar si el precio es por unidad o por paquete");
  return m;
}

export interface RequestCheck { ok: boolean; problems: string[] }
/** ¿Se puede comparar? Artículo, unidades, plazo y al menos dos ofertas con etiqueta propia y distinta. */
export function checkRequest(product: string, quantity: number, deadline: string, quotes: Quote[], minOffers = 2): RequestCheck {
  const p: string[] = [];
  if (!product.trim()) p.push("Describe el artículo y su especificación.");
  if (!Number.isInteger(quantity) || quantity < 1) p.push("Indica cuántas unidades necesitas (entero positivo).");
  if (!isDate(deadline)) p.push("Indica antes de qué fecha debe llegar.");
  if (quotes.length < minOffers) p.push(minOffers === 1 ? "Aporta al menos un presupuesto (documento o datos)." : "Añade al menos dos ofertas.");
  const labels = quotes.map((q) => q.label.trim().toLowerCase());
  if (labels.some((l) => !l)) p.push("Pon una etiqueta a cada oferta.");
  else if (new Set(labels).size !== labels.length) p.push("Las etiquetas de las ofertas deben ser distintas.");
  return { ok: p.length === 0, problems: p };
}

export function evaluateQuote(q: Quote, quantity: number, deadline: string): Evaluation {
  const missing = missingConditions(q);
  const base = { id: q.id, label: q.label, missing, supplier: q.supplier, deliveryDate: q.deliveryDate, shipping: q.shipping };
  if (missing.length)
    return { ...base, status: "invalid", reason: `Falta o no es válido: ${missing.join(", ")}.`, units: 0, surplus: 0, lots: 0, goodsCents: 0, totalCents: null };
  const lots = Math.ceil(quantity / q.lot);
  const units = lots * q.lot;
  const goodsCents = q.mode === "pack" ? lots * q.priceCents : units * q.priceCents;
  const totalCents = q.shipping.kind === "unknown" ? null : goodsCents + (q.shipping.kind === "amount" ? q.shipping.cents : 0);
  const calc = { ...base, units, surplus: units - quantity, lots, goodsCents, totalCents };
  if (totalCents === null) return { ...calc, status: "unknown_cost", reason: `Portes desconocidos: subtotal conocido ${euros(goodsCents)} sin portes. Indica el importe o márcalos como incluidos para evaluarla.` };
  if (q.pending) return { ...calc, status: "pending", reason: "Pendiente de confirmar por el proveedor." };
  if (q.deliveryDate >= deadline) return { ...calc, status: "late", reason: "Fuera de plazo: llega el día límite o después." };
  return { ...calc, status: "eligible", reason: "Cumple plazo, datos e importe completo." };
}

const unitsText = (e: Evaluation, quantity: number) => e.surplus ? `${e.units} uds (${e.surplus} más de las ${quantity} pedidas)` : `exactamente ${e.units} uds`;

function explain(w: Evaluation, r: Evaluation | null, quantity: number): string {
  const head = `${w.supplier} (${w.label}) entrega ${unitsText(w, quantity)} por ${euros(w.totalCents ?? 0)} con ${shippingLabel(w.shipping)}.`;
  if (!r) return `${head} Es la única oferta válida, así que no hay con qué comparar ni ahorro que calcular.`;
  return `${head} ${r.supplier} (${r.label}) entrega ${unitsText(r, quantity)} por ${euros(r.totalCents ?? 0)} con ${shippingLabel(r.shipping)}.`;
}

/** Desempate: menor total → entrega antes → menos sobrante → orden de proveedor. */
export function compareQuotes(quotes: Quote[], quantity: number, deadline: string): Comparison {
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("La cantidad debe ser un entero positivo.");
  if (!isDate(deadline)) throw new Error("Fecha límite no válida.");
  const evaluations = quotes.map((q) => evaluateQuote(q, quantity, deadline));
  const eligible = evaluations.filter((e) => e.status === "eligible").sort((a, b) =>
    (a.totalCents ?? 0) - (b.totalCents ?? 0) || a.deliveryDate.localeCompare(b.deliveryDate) || a.surplus - b.surplus || a.id.localeCompare(b.id));
  const winner = eligible[0] ?? null;
  const second = eligible[1] ?? null;
  let tieBreak: string | null = null;
  if (winner && second && winner.totalCents === second.totalCents) {
    tieBreak = winner.deliveryDate !== second.deliveryDate ? "Empate en total: gana la entrega más temprana."
      : winner.surplus !== second.surplus ? "Empate en total y fecha: gana la que deja menos unidades sobrantes."
      : "Empate completo: se elige por orden de proveedor.";
  }
  const recommendation: Recommendation | null = winner ? {
    winner, runnerUp: second,
    savingsCents: second ? (second.totalCents ?? 0) - (winner.totalCents ?? 0) : null,
    reason: explain(winner, second, quantity) + (tieBreak ? ` ${tieBreak}` : ""),
  } : null;
  return { quantity, deadline, evaluations, winner, recommendation, tieBreak, noOfferReason: winner ? null : "Ninguna oferta es elegible: revisa plazo, importes desconocidos, datos o confirmaciones pendientes." };
}

export function orderDraft(c: Comparison, quotes: Quote[]): string | null {
  const w = c.winner; if (!w || w.totalCents === null) return null;
  const q = quotes.find((x) => x.id === w.id); if (!q) return null;
  const s = c.recommendation?.savingsCents;
  return [
    "BORRADOR DE PEDIDO — NO ENVIADO",
    `Proveedor: ${q.supplier} (${q.label})`,
    `Artículo: ${q.product}`,
    `Cantidad solicitada: ${c.quantity} · unidades a pedir: ${w.units}${w.surplus ? ` (${w.surplus} sobrantes por lote)` : ""}`,
    q.mode === "pack" ? `Paquetes: ${w.lots} × ${q.lot} uds a ${euros(q.priceCents)}` : `Precio: ${euros(q.priceCents)}/ud, múltiplos de ${q.lot}`,
    `Mercancía: ${euros(w.goodsCents)}`,
    `Portes: ${q.shipping.kind === "included" ? "incluidos" : q.shipping.kind === "amount" ? euros(q.shipping.cents) : "desconocidos"}`,
    `TOTAL: ${euros(w.totalCents)}`,
    `Entrega prevista: ${w.deliveryDate} (límite: antes de ${c.deadline})`,
    ...(s !== null && s !== undefined ? [`Ahorro frente a la otra oferta válida: ${euros(s)}`] : ["Única oferta válida: sin comparación de ahorro."]),
    ...c.evaluations.filter((e) => e.status !== "eligible").map((e) => `Descartada ${e.label}: ${e.reason}`),
    ...(c.tieBreak ? [`Nota: ${c.tieBreak}`] : []),
  ].join("\n");
}
