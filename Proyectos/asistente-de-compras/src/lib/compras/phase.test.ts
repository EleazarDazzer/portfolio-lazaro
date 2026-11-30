import { describe, test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { SENDABLE, offerPhase } from "./batch";
import { compareQuotes } from "./compare";
import { blankQuote, type Quote } from "./quotes";

describe("estado real de cada oferta", () => {
  test("en revisión no se reenvía; leyendo tampoco (sin doble envío)", () => {
    strictEqual(offerPhase("send", { status: "ok", fingerprint: "f" }, "f"), "review");
    strictEqual(offerPhase("send", { status: "reading" }, "f"), "reading");
    strictEqual(SENDABLE.includes("review") || SENDABLE.includes("reading"), false);
  });
  test("pendiente, error y documento cambiado sí se envían", () => {
    strictEqual(offerPhase("send", undefined, "f"), "pending");
    strictEqual(offerPhase("send", { status: "error" }, "f"), "error");
    strictEqual(offerPhase("send", { status: "ok", fingerprint: "viejo" }, "f"), "changed");
    deepStrictEqual(["pending", "error", "changed"].every((p) => SENDABLE.includes(p as never)), true);
  });
  test("aplicada y manual no se envían", () => {
    strictEqual(offerPhase("done", undefined, "f"), "done");
    strictEqual(offerPhase("manual", undefined, null), "manual");
  });
});

const base = (id: string, p: Partial<Quote>): Quote => ({ ...blankQuote(id, id, "x"), sameItem: true, ...p });
const ladera = base("L", { supplier: "Ladera", mode: "pack", priceCents: 2200, lot: 10, shipping: { kind: "amount", cents: 600 }, deliveryDate: "2026-12-09" });
const bruma = base("B", { supplier: "Bruma", mode: "unit", priceCents: 260, lot: 5, shipping: { kind: "included" }, deliveryDate: "2026-12-10" });
describe("Ladera vs Bruma, antes del 11 dic 2026", () => {
  test("25 uds: Bruma 65 € gana a Ladera 72 €", () => {
    const c = compareQuotes([ladera, bruma], 25, "2026-12-11");
    deepStrictEqual(c.evaluations.map((e) => [e.supplier, e.totalCents]), [["Ladera", 7200], ["Bruma", 6500]]);
    strictEqual(c.recommendation?.winner.supplier, "Bruma");
  });
  test("30 uds: Ladera 72 € gana a Bruma 78 €", () => {
    const c = compareQuotes([ladera, bruma], 30, "2026-12-11");
    deepStrictEqual(c.evaluations.map((e) => [e.supplier, e.totalCents]), [["Ladera", 7200], ["Bruma", 7800]]);
    strictEqual(c.recommendation?.winner.supplier, "Ladera");
  });
});

import { suggestProduct } from "./batch";
describe("propuesta de artículo tras leer", () => {
  test("propone el artículo leído más repetido si el encargo está vacío", () => {
    strictEqual(suggestProduct("", [{ readProduct: "Caja 40x30x20" }, { readProduct: "Caja 40x30x20" }, { readProduct: "Caja" }]), "Caja 40x30x20");
  });
  test("nunca sustituye el texto escrito por el usuario", () => {
    strictEqual(suggestProduct("Mi caja kraft", [{ readProduct: "Otra" }]), "Mi caja kraft");
  });
  test("sin lecturas no inventa nada", () => { strictEqual(suggestProduct("", [{}]), ""); });
});
