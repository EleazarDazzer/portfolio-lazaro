import { describe, test } from "node:test";
import { strictEqual, deepStrictEqual } from "node:assert";
import { applyRead, docFingerprint, hasContent, planOffer, primaryLabel } from "./batch";
import { blankQuote } from "./quotes";
import { checkRequest } from "./compare";

const blank = () => blankQuote("x", "Oferta 1", "papel");
const read = { supplier: "Papelera Sur", product: "papel", mode: "unit" as const, priceCents: 300, lot: 5, shippingKind: "included" as const, shippingCents: null, deliveryDate: "2026-12-05", references: [], referencesVerified: true, warnings: [], notes: [], pricingDoubt: null };

describe("acción única de análisis", () => {
  test("fichas vacías no cuentan", () => {
    strictEqual(hasContent(blank(), { method: "manual" }), false);
    strictEqual(hasContent(blank(), { method: "email" }), false);
    strictEqual(hasContent({ ...blank(), supplier: "X" }, { method: "manual" }), true);
    strictEqual(hasContent(blank(), { method: "pdf", pdf: { name: "a.pdf", size: 10, lastModified: 1 } }), true);
  });
  test("etiqueta según número de presupuestos", () => {
    strictEqual(primaryLabel(1), "Analizar presupuesto");
    strictEqual(primaryLabel(2), "Comparar 2 presupuestos");
    strictEqual(primaryLabel(4), "Comparar 4 presupuestos");
  });
  test("solo se reenvía un documento nuevo o cambiado", () => {
    const q = { ...blank(), docText: "Precio 3 € por unidad, portes incluidos" };
    const fp = docFingerprint(q, { method: "email" })!;
    strictEqual(planOffer(q, { method: "email" }, undefined, true), "send");
    strictEqual(planOffer(q, { method: "email" }, fp, true), "done");
    strictEqual(planOffer({ ...q, docText: q.docText + " ok" }, { method: "email" }, fp, true), "send");
    strictEqual(planOffer(q, { method: "email" }, undefined, false), "manual");
    strictEqual(planOffer({ ...blank(), supplier: "Y" }, { method: "manual" }, undefined, true), "manual");
  });
  test("una lectura no pisa correcciones manuales", () => {
    const q = { ...blank(), source: "correo pegado" as const, priceCents: 280, edited: ["priceCents" as const] };
    const { quote, kept } = applyRead(q, read);
    deepStrictEqual(kept, ["priceCents"]);
    strictEqual(quote.priceCents, 280); strictEqual(quote.supplier, "Papelera Sur"); strictEqual(quote.lot, 5);
  });
  test("comparación propia admite analizar una sola oferta", () => {
    strictEqual(checkRequest("papel", 10, "2026-12-10", [blank()], 1).ok, true);
    strictEqual(checkRequest("papel", 10, "2026-12-10", [], 1).ok, false);
  });
});

import { emailReady, readStillCurrent } from "./batch";
describe("lectura automática al pegar o elegir", () => {
  test("no envía un correo a medio escribir", () => {
    strictEqual(emailReady("Hola, te paso"), false);
    strictEqual(emailReady("Hola, te paso el presupuesto que me pediste la semana pasada, saludos"), false);
    strictEqual(emailReady("Hola: 2,60 € por unidad, en múltiplos de 5. Portes incluidos. Entrega el 10 de diciembre de 2026."), true);
  });
  test("una respuesta antigua no sobrescribe la ficha si cambió o se quitó el documento", () => {
    strictEqual(readStillCurrent("pdf:a", "pdf:a", true), true);
    strictEqual(readStillCurrent("pdf:a", "pdf:b", true), false);
    strictEqual(readStillCurrent("pdf:a", undefined, true), false);
    strictEqual(readStillCurrent("pdf:a", "pdf:a", false), false);
  });
});
