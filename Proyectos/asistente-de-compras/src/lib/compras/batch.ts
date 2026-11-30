// Lógica pura de la acción única «Analizar / Comparar»: qué ofertas cuentan, qué documento se envía y cómo se aplica una lectura.
import type { Extracted } from "./assistant.functions";
import type { Quote, QuoteField } from "./quotes";
import { missingConditions } from "./compare";

/** Pending fields are only validated after this specific offer was submitted; equivalence belongs to the joint local step. */
export function offerValidation(q: Quote, attemptedIds: readonly string[], phase: Phase, invalidAmounts: readonly QuoteField[] = []): string[] {
  if (phase === "ignore" || phase === "reading" || phase === "pending" || phase === "changed") return [];
  const gaps = missingConditions({ ...q, sameItem: true, pricingDoubt: undefined });
  if (attemptedIds.includes(q.id)) return gaps;
  return gaps.filter((g) =>
    g === "precio" ? Number.isFinite(q.priceCents) || invalidAmounts.includes("priceCents") :
    g === "unidades por paquete" || g === "múltiplo de pedido" ? Number.isFinite(q.lot) :
    g === "importe de portes" ? q.shipping.kind === "amount" && (Number.isFinite(q.shipping.cents) || invalidAmounts.includes("shipping")) :
    g === "fecha de entrega" ? Boolean(q.deliveryDate) : false);
}

export type Method = "pdf" | "email" | "manual";
export interface DocInfo { method: Method; pdf?: { name: string; size: number; lastModified: number } }

function hash(s: string): string { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

/** Huella del documento aportado; null si no hay documento (entrada manual o sin aportar). */
export function docFingerprint(q: Quote, d: DocInfo): string | null {
  if (d.method === "email") return q.docText.trim().length >= 10 ? `email:${hash(q.docText.trim())}` : null;
  if (d.method === "pdf") return d.pdf ? `pdf:${d.pdf.name}:${d.pdf.size}:${d.pdf.lastModified}` : null;
  return null;
}

/** Una ficha cuenta si tiene documento o algún dato tecleado; las vacías se ignoran. */
export function hasContent(q: Quote, d: DocInfo): boolean {
  return docFingerprint(q, d) !== null || Boolean(q.supplier.trim()) || Number.isFinite(q.priceCents) || Boolean(q.deliveryDate) || q.shipping.kind !== "unknown";
}

export type Phase = "ignore" | "manual" | "done" | "pending" | "reading" | "review" | "error" | "changed";
type ReadLike = { status: "reading" } | { status: "ok"; fingerprint: string } | { status: "error" } | undefined;
/** Estado real de cada oferta: deriva texto y acciones; solo pending/changed/error se envían al pulsar la acción principal. */
export function offerPhase(plan: Plan, read: ReadLike, currentFp: string | null): Phase {
  if (read?.status === "reading") return "reading";
  if (read?.status === "ok") return read.fingerprint === currentFp ? "review" : "changed";
  if (read?.status === "error") return "error";
  return plan === "send" ? "pending" : plan;
}
export const SENDABLE: Phase[] = ["pending", "changed", "error"];

export type Plan = "ignore" | "manual" | "send" | "done";
/** Qué hará la acción con cada oferta: enviar solo documentos nuevos o cambiados desde su última lectura aplicada. */
export function planOffer(q: Quote, d: DocInfo, processed: string | undefined, aiEnabled: boolean): Plan {
  if (!hasContent(q, d)) return "ignore";
  const fp = docFingerprint(q, d);
  if (!fp || !aiEnabled) return "manual";
  return fp === processed ? "done" : "send";
}

export function primaryLabel(n: number): string {
  return n === 0 ? "Analizar presupuesto" : n === 1 ? "Analizar presupuesto" : `Comparar ${n} presupuestos`;
}

/** Aplica una lectura sin pisar los campos que el usuario corrigió a mano. Devuelve también qué se conservó. */
export function applyRead(q: Quote, d: Extracted): { quote: Quote; kept: QuoteField[] } {
  const shipping: Quote["shipping"] = d.shippingKind === "included" ? { kind: "included" } : d.shippingKind === "amount" && d.shippingCents !== null ? { kind: "amount", cents: d.shippingCents } : { kind: "unknown" };
  const read: Partial<Quote> = { supplier: d.supplier, mode: d.mode, priceCents: d.priceCents, lot: d.lot, shipping, deliveryDate: d.deliveryDate };
  const kept = q.edited.filter((f) => f in read);
  const next: Quote = { ...q };
  for (const [k, v] of Object.entries(read) as [keyof Quote, never][]) if (!kept.includes(k as QuoteField)) next[k] = v;
  const userDecided = kept.some((f) => f === "mode" || f === "priceCents" || f === "lot");
  return { quote: { ...next, source: "lectura IA", edited: kept, readProduct: d.product.trim() || undefined, pricingDoubt: userDecided ? undefined : d.pricingDoubt ?? undefined }, kept };
}

/** Propuesta de artículo a partir de las lecturas aplicadas (la más repetida); nunca sustituye un texto ya escrito por el usuario. */
export function suggestProduct(current: string, quotes: Pick<Quote, "readProduct">[]): string {
  if (current.trim()) return current;
  const count = new Map<string, number>();
  for (const q of quotes) { const p = q.readProduct?.trim(); if (p) count.set(p, (count.get(p) ?? 0) + 1); }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** Un correo pegado solo se envía solo cuando parece un presupuesto completo: evita lecturas mientras se escribe a medias. */
export function emailReady(text: string): boolean {
  const t = text.trim();
  return t.length >= 60 && /\d/.test(t) && /€|eur|precio|unidad|ud|caja|paquete|lote|porte|envío|entrega/i.test(t);
}

/** Una respuesta de lectura solo se aplica si la ficha sigue existiendo con el mismo documento que se envió. */
export function readStillCurrent(sentFingerprint: string, currentFingerprint: string | null | undefined, mounted: boolean): boolean {
  return mounted && currentFingerprint === sentFingerprint;
}
