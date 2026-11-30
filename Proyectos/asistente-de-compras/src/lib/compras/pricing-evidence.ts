/** Cotejo determinista del tipo de precio leído frente al texto del documento o sus citas. */
export interface PricingRead { mode: "pack" | "unit"; priceCents: number; lot: number }

const UNIT = "(?:caja|unidad|ud|uds|u|unid|pieza|hoja|rollo|bote|bolsa|botella|caja individual)";
const PACK = "(?:paquete|pack|lote|bulto|fardo|blíster|blister|estuche)";
const EUR = "(\\d{1,6}(?:[.,]\\d{1,2})?)\\s*(?:€|eur(?:os)?)";
const toCents = (s: string) => Math.round(Number(s.replace(",", ".")) * 100);

/** Devuelve un motivo de duda (para que el usuario aclare) o null si la lectura es coherente con la evidencia. */
export function pricingDoubt(r: PricingRead, evidence: string): string | null {
  const t = evidence.toLowerCase().replace(/\s+/g, " ");
  const unitPrices = [...t.matchAll(new RegExp(`${EUR}\\s*(?:\\/|por|cada|la|el)\\s*(?:${UNIT})\\b`, "g"))].map((m) => toCents(m[1]));
  const packPrices: { cents: number; size: number | null }[] = [];
  for (const m of t.matchAll(new RegExp(`${EUR}\\s*(?:\\/|por|cada|el)\\s*${PACK}(?:\\s*de\\s*(\\d+))?`, "g"))) packPrices.push({ cents: toCents(m[1]), size: m[2] ? Number(m[2]) : null });
  for (const m of t.matchAll(new RegExp(`${PACK}s?\\s*de\\s*(\\d+)\\s*\\w*\\s*(?:a|por|:)\\s*${EUR}`, "g"))) packPrices.push({ cents: toCents(m[2]), size: Number(m[1]) });
  const multiples = [...t.matchAll(/m[úu]ltiplos?\s*de\s*(\d+)/g)].map((m) => Number(m[1]));
  const unitHit = unitPrices.includes(r.priceCents);
  const pack = packPrices.find((p) => p.cents === r.priceCents);
  if (unitHit && pack) return "El documento cita este importe a la vez por unidad y por paquete: confirma cuál es.";
  if (r.mode === "pack" && unitHit) return `El documento da ${(r.priceCents / 100).toFixed(2).replace(".", ",")} € por unidad${multiples.length ? ` y el ${multiples[0]} es un múltiplo de pedido` : ""}, pero se leyó como precio por paquete: confirma el tipo de precio.`;
  if (r.mode === "unit" && pack) return `El documento da ${(r.priceCents / 100).toFixed(2).replace(".", ",")} € por paquete${pack.size ? ` de ${pack.size}` : ""}, pero se leyó como precio por unidad: confirma el tipo de precio.`;
  if (r.mode === "pack" && pack?.size && pack.size !== r.lot) return `El paquete del documento es de ${pack.size} unidades, no de ${r.lot}: confirma el tamaño.`;
  if (r.mode === "unit" && unitHit && multiples.length && !multiples.includes(r.lot)) return `El documento indica múltiplos de ${multiples[0]}, no de ${r.lot}: confirma el múltiplo.`;
  if (r.mode === "pack" && !pack && !unitHit && multiples.includes(r.lot)) return `El ${r.lot} aparece como múltiplo de pedido, no como tamaño de paquete: confirma si el precio es por unidad o por paquete.`;
  return null;
}
