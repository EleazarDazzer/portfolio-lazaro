import { describe, test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { offerValidation } from "./batch";
import { blankQuote } from "./quotes";
import { compareQuotes } from "./compare";

const ladera = { ...blankQuote("L", "Ladera", "Caja"), supplier: "Ladera", mode: "pack" as const, priceCents: 2200, lot: 10, shipping: { kind: "amount" as const, cents: 600 }, deliveryDate: "2026-12-09" };
const bruma = { ...blankQuote("B", "Bruma", "Caja"), supplier: "Bruma", priceCents: 260, lot: 5, shipping: { kind: "included" as const }, deliveryDate: "2026-12-10" };
describe("validación separada de autorrelleno y equivalencia", () => {
  test("dos lecturas sin confirmar equivalencia no muestran errores antes de calcular", () => {
    deepStrictEqual(offerValidation(ladera, [], "done"), []);
    deepStrictEqual(offerValidation(bruma, [], "done"), []);
    strictEqual(compareQuotes([ladera, bruma], 25, "2026-12-11").winner, null);
  });
  test("equivalencia nunca se duplica en la validación de la ficha", () => {
    deepStrictEqual(offerValidation(ladera, ["L", "B"], "done"), []);
  });
  test("una oferta nueva no hereda el intento de otra", () => {
    const q = { ...blankQuote("new", "Nueva", ""), supplier: "Nueva" };
    deepStrictEqual(offerValidation(q, ["L", "B"], "manual"), []);
    deepStrictEqual(offerValidation(q, ["new"], "manual"), ["precio", "fecha de entrega"]);
    deepStrictEqual(offerValidation(q, ["new"], "reading"), []);
  });
  test("datos explícitamente inválidos siguen señalados sin intento", () => {
    deepStrictEqual(offerValidation({ ...ladera, lot: 0 }, [], "done"), ["unidades por paquete"]);
  });
  test("un importe no numérico es inválido; un campo borrado sigue pendiente antes de calcular", () => {
    const q = { ...ladera, priceCents: Number.NaN };
    deepStrictEqual(offerValidation(q, [], "done", ["priceCents"]), ["precio"]);
    deepStrictEqual(offerValidation(q, [], "done", []), []);
  });
  test("confirmar conserva elegibilidad y totales a 25 y 30", () => {
    const qs = [ladera, bruma].map((q) => ({ ...q, sameItem: true }));
    const c25 = compareQuotes(qs, 25, "2026-12-11");
    strictEqual(c25.winner?.supplier, "Bruma");
    strictEqual(c25.winner?.totalCents, 6500);
    const c30 = compareQuotes(qs, 30, "2026-12-11");
    strictEqual(c30.winner?.supplier, "Ladera");
    strictEqual(c30.winner?.totalCents, 7200);
  });
});