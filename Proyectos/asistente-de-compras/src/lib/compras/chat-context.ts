// Contexto que recibe Gemini en el chat. Puro y comprobable sin llamar a la IA.
import { euros, shippingLabel, type Comparison } from "./compare";
import type { Quote, QuoteField } from "./quotes";

const FIELD: Record<QuoteField, string> = { supplier: "proveedor", mode: "tipo de precio", priceCents: "precio", lot: "lote/múltiplo", shipping: "portes", deliveryDate: "fecha de entrega", pending: "pendiente de confirmar" };
const STATUS: Record<string, string> = { eligible: "elegible", pending: "pendiente de confirmar", late: "fuera de plazo", unknown_cost: "importe desconocido (no elegible)", invalid: "datos no válidos" };

export const RULES = `REGLAS DEL CÁLCULO (las aplica una función fija del servidor en céntimos; tú no calculas importes):
- Se compran lotes completos: unidades = ceil(cantidad / lote) × lote. Por paquete: mercancía = paquetes × precio; por unidad: mercancía = unidades × precio.
- Total = mercancía + portes. Portes incluidos = 0 €. Portes desconocidos ⇒ total desconocido y la oferta NO es elegible (un vacío nunca cuenta como 0).
- Elegible si datos válidos, importe completo, no pendiente y entrega ANTES de la fecha límite (exclusiva).
- Gana el menor total; empates: entrega más temprana, menos sobrante, orden de proveedor.
- Solo hay ahorro si hay dos o más ofertas elegibles.`;

export function describeQuote(q: Quote): string {
  const price = q.mode === "pack" ? `${euros(q.priceCents)} por paquete de ${q.lot}` : `${euros(q.priceCents)}/ud en múltiplos de ${q.lot}`;
  const edits = q.edited.length ? `EDITADO A MANO por el usuario (difiere de la fuente): ${q.edited.map((f) => FIELD[f]).join(", ")}` : "sin ediciones manuales";
  return `${q.label} · ${q.supplier}: ${price}; ${shippingLabel(q.shipping)}; entrega ${q.deliveryDate}${q.pending ? "; pendiente de confirmar" : ""}. Procedencia: ${q.source} (${q.docLabel}); ${edits}.`;
}

export function describeComparison(c: Comparison): string {
  const rows = c.evaluations.map((e) => `- ${e.label}: ${STATUS[e.status]}; ${e.status === "invalid" ? "sin cálculo" : `${e.units} uds (sobrante ${e.surplus}), mercancía ${euros(e.goodsCents)}, ${shippingLabel(e.shipping)}, total ${e.totalCents === null ? "desconocido" : euros(e.totalCents)}`}. ${e.reason}`);
  const r = c.recommendation;
  const rec = r ? `Recomendada: ${r.winner.label} (${r.winner.supplier}), ${euros(r.winner.totalCents ?? 0)}. ${r.savingsCents === null ? "Única válida: no hay ahorro." : `Ahorro frente a ${r.runnerUp?.label}: ${euros(r.savingsCents)}.`}` : `Sin recomendación: ${c.noOfferReason}`;
  return `RESULTADO VALIDADO (cantidad ${c.quantity}, llegada antes de ${c.deadline}):\n${rows.join("\n")}\n${rec}`;
}

export function buildChatContext(quotes: Quote[], c: Comparison): string {
  const docs = quotes.map((q) => `--- Condiciones originales ${q.label} (${q.docLabel}) ---\n${q.docText || "(sin texto original transcrito; datos introducidos a mano)"}`).join("\n");
  return [RULES, `ARTÍCULO: ${quotes[0]?.product ?? ""}`, "DATOS ACTUALES DE LAS OFERTAS:", ...quotes.map(describeQuote), describeComparison(c), docs].join("\n\n");
}

/** Importes en euros que aparecen en un texto, normalizados (p. ej. «270,00»). */
export function amountsIn(text: string): string[] {
  return [...text.matchAll(/(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})\s?€/g)].map((m) => `${(m[1] ?? "").replace(/\./g, "")},${m[2] ?? ""}`);
}
/** La respuesta de la IA solo puede citar importes que ya calculó el servidor. */
export function answerUsesOnlyKnownAmounts(answer: string, context: string): boolean {
  const known = new Set(amountsIn(context));
  return amountsIn(answer).every((a) => known.has(a));
}

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const unitsWord = (n: number) => `${n} ${n === 1 ? "unidad" : "unidades"}`;
function offerLine(e: Comparison["evaluations"][number]): string {
  if (e.status === "invalid") return `${e.supplier}: sin cálculo (${e.reason})`;
  const total = e.totalCents === null ? "total desconocido" : euros(e.totalCents);
  const extra = e.surplus > 0 ? `compra ${unitsWord(e.units)} por sus lotes (sobran ${e.surplus})` : `compra ${unitsWord(e.units)} justas`;
  const ship = e.shipping.kind === "included" ? "portes incluidos" : e.shipping.kind === "amount" ? `portes ${euros(e.shipping.cents)}` : "portes desconocidos";
  return `${e.supplier}: ${total}; ${extra}; ${ship}${e.status === "eligible" ? "" : ` (${STATUS[e.status]})`}`;
}
function scenario(c: Comparison): string {
  const w = c.recommendation;
  const head = w ? `gana ${w.winner.supplier} con ${euros(w.winner.totalCents ?? 0)}${w.savingsCents !== null && w.runnerUp ? `, ${euros(w.savingsCents)} menos que ${w.runnerUp.supplier}` : " (única oferta válida, sin ahorro que comparar)"}` : `no hay oferta elegible (${c.noOfferReason ?? "faltan datos"})`;
  return `Con ${unitsWord(c.quantity)} (llegada antes del ${day(c.deadline)}) ${head}.\n${c.evaluations.map((e) => `- ${offerLine(e)}`).join("\n")}`;
}
/** Respuesta visible y determinista cuando el seguimiento cambia el encargo: explica antes y después con los datos actuales. */
export function explainChange(before: Comparison, after: Comparison): string {
  const bw = before.winner, aw = after.winner;
  let cause: string;
  if (!bw || !aw) cause = "El cambio de encargo altera qué ofertas son elegibles; revisa los motivos de cada una.";
  else if (bw.id === aw.id) cause = `El proveedor no cambia: ${aw.supplier} sigue siendo el más barato.`;
  else {
    const parts: string[] = [];
    const bPrev = before.evaluations.find((e) => e.id === aw.id), bNow = after.evaluations.find((e) => e.id === bw.id);
    if (bPrev && bPrev.surplus > 0 && after.evaluations.find((e) => e.id === aw.id)?.surplus === 0) parts.push(`antes ${aw.supplier} obligaba a comprar ${bPrev.surplus} de más por su lote y ahora la cantidad encaja justa`);
    if (bNow && bNow.surplus > 0) parts.push(`ahora ${bw.supplier} obliga a comprar ${bNow.surplus} de más`);
    if (aw.shipping.kind === "amount" && bw.shipping.kind === "included") parts.push(`con más volumen, el precio de ${aw.supplier} compensa sus portes fijos frente a los portes incluidos de ${bw.supplier}`);
    else if (aw.shipping.kind === "included" && bw.shipping.kind === "amount") parts.push(`los portes incluidos de ${aw.supplier} pesan más que el precio de ${bw.supplier}`);
    if (!parts.length) parts.push("el total de cada oferta crece de forma distinta con la cantidad");
    cause = `Cambia de ${bw.supplier} a ${aw.supplier} porque ${parts.join("; ")}.`;
  }
  return `${cause}\n\nAntes. ${scenario(before)}\n\nAhora. ${scenario(after)}`;
}
