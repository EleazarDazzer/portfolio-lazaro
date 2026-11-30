import { describe, test as it } from "node:test";
import { deepStrictEqual, match, strictEqual, notStrictEqual } from "node:assert";
import { pricingDoubt } from "./pricing-evidence";
import { evaluateQuote } from "./compare";
import { blankQuote } from "./quotes";

const unitSrc = "Precio: 3,20 € por caja, en múltiplos de 5. Portes incluidos.";
const packSrc = "Precio: paquete de 5 cajas por 3,20 €. Portes incluidos.";
const q = (mode: "pack" | "unit") => ({ ...blankQuote("x", "X", "caja"), supplier: "S", sameItem: true, mode, priceCents: 320, lot: 5, shipping: { kind: "included" as const }, deliveryDate: "2026-12-01" });

describe("cotejo del tipo de precio", () => {
  it("la lectura equivocada observada (múltiplo leído como paquete) exige aclarar", () => {
    match(pricingDoubt({ mode: "pack", priceCents: 320, lot: 5 }, unitSrc) ?? "", /por unidad/);
  });
  it("la lectura correcta por unidad no genera duda", () => {
    strictEqual(pricingDoubt({ mode: "unit", priceCents: 320, lot: 5 }, unitSrc), null);
  });
  it("respeta el precio explícito por paquete", () => {
    strictEqual(pricingDoubt({ mode: "pack", priceCents: 320, lot: 5 }, packSrc), null);
    match(pricingDoubt({ mode: "unit", priceCents: 320, lot: 5 }, packSrc) ?? "", /por paquete/);
  });
  it("detecta tamaño de paquete distinto", () => {
    match(pricingDoubt({ mode: "pack", priceCents: 320, lot: 6 }, packSrc) ?? "", /5 unidades/);
  });
  it("con duda pendiente la oferta no es elegible; al aclarar sí", () => {
    notStrictEqual(evaluateQuote({ ...q("pack"), pricingDoubt: "x" }, 12, "2026-12-04").status, "eligible");
    strictEqual(evaluateQuote(q("pack"), 12, "2026-12-04").status, "eligible");
  });
  it("12 pedidas: 3,20 €/caja múltiplos de 5 → 15 cajas, 48 €", () => {
    const e = evaluateQuote(q("unit"), 12, "2026-12-04");
    deepStrictEqual([e.units, e.totalCents], [15, 4800]);
  });
  it("12 pedidas: paquete de 5 por 3,20 € → 15 cajas, 9,60 €", () => {
    const e = evaluateQuote(q("pack"), 12, "2026-12-04");
    deepStrictEqual([e.units, e.totalCents], [15, 960]);
  });
});
