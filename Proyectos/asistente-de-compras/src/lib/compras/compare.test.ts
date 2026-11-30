import { describe, test } from "node:test";
import { strictEqual, throws, ok, deepStrictEqual } from "node:assert";
import { checkRequest, compareQuotes, missingConditions, orderDraft, parseEuros, shippingFromInput } from "./compare";
import { SAMPLE_QUOTES, DEFAULT_DEADLINE, blankQuote, type Quote } from "./quotes";
import { answerUsesOnlyKnownAmounts, buildChatContext, explainChange } from "./chat-context";
import { chatInput } from "./chat-input";

const q = (over: Partial<Quote>[]) => SAMPLE_QUOTES.map((x, i) => ({ ...x, ...over[i] }));

describe("asistente de compras", () => {
  test("60 uds: recomienda B Cartonajes Anaga 270,00, ahorro 50,40, sin sobrante", () => {
    const r = compareQuotes(SAMPLE_QUOTES, 60, DEFAULT_DEADLINE).recommendation;
    strictEqual(r?.winner.id, "B"); strictEqual(r?.winner.supplier, "Cartonajes Anaga");
    strictEqual(r?.winner.totalCents, 27000); strictEqual(r?.winner.units, 60); strictEqual(r?.winner.surplus, 0);
    strictEqual(r?.savingsCents, 5040); strictEqual(r?.runnerUp?.totalCents, 32040);
  });
  test("72 uds: recomienda A Embalajes Teide 320,40, ahorro 3,60, ambas 72", () => {
    const r = compareQuotes(SAMPLE_QUOTES, 72, DEFAULT_DEADLINE).recommendation;
    strictEqual(r?.winner.id, "A"); strictEqual(r?.winner.totalCents, 32040); strictEqual(r?.savingsCents, 360);
    strictEqual(r?.winner.units, 72); strictEqual(r?.runnerUp?.units, 72);
  });
  test("una sola oferta válida: no se afirma ahorro", () => {
    const c = compareQuotes(SAMPLE_QUOTES, 72, "2026-12-03");
    strictEqual(c.evaluations.find((e) => e.id === "A")?.status, "late");
    strictEqual(c.winner?.id, "B"); strictEqual(c.recommendation?.savingsCents, null);
    ok(!/ahorr/i.test(c.recommendation?.reason ?? "x") || /no hay/.test(c.recommendation?.reason ?? ""));
    ok(orderDraft(c, SAMPLE_QUOTES)?.includes("sin comparación de ahorro"));
  });
  test("oferta pendiente no es elegible", () => strictEqual(compareQuotes(q([{}, { pending: true }]), 60, DEFAULT_DEADLINE).winner?.id, "A"));
  test("sin oferta elegible: sin recomendación ni borrador", () => {
    const c = compareQuotes(SAMPLE_QUOTES, 60, "2026-12-02");
    strictEqual(c.winner, null); strictEqual(c.recommendation, null); strictEqual(orderDraft(c, SAMPLE_QUOTES), null);
  });
  test("empate en total: gana la entrega más temprana", () => {
    const c = compareQuotes(q([{ priceCents: 10080, shipping: { kind: "included" }, deliveryDate: "2026-12-01" }, { priceCents: 420 }]), 24, DEFAULT_DEADLINE);
    strictEqual(c.winner?.id, "A"); ok(c.tieBreak);
  });
  test("datos inválidos no se evalúan", () => strictEqual(compareQuotes(q([{ priceCents: 0 }, {}]), 60, DEFAULT_DEADLINE).evaluations[0]?.status, "invalid"));
  test("cantidad no válida se rechaza", () => throws(() => compareQuotes(SAMPLE_QUOTES, 0, DEFAULT_DEADLINE)));

  test("portes borrados: vacío es desconocido, nunca 0", () => {
    strictEqual(parseEuros(""), null); strictEqual(parseEuros("  "), null);
    deepStrictEqual(shippingFromInput(""), { kind: "unknown" });
    deepStrictEqual(shippingFromInput("0"), { kind: "amount", cents: 0 });
    ok(Number.isNaN(parseEuros("abc"))); strictEqual(parseEuros("18,00 €"), 1800);
  });
  test("A con portes desconocidos a 72: no elegible, subtotal conocido 302,40, gana B sin ahorro", () => {
    const c = compareQuotes(q([{ shipping: shippingFromInput("") }, {}]), 72, DEFAULT_DEADLINE);
    const a = c.evaluations.find((e) => e.id === "A");
    strictEqual(a?.status, "unknown_cost"); strictEqual(a?.totalCents, null); strictEqual(a?.goodsCents, 30240);
    ok(a?.reason.includes("302,40"));
    strictEqual(c.winner?.id, "B"); strictEqual(c.recommendation?.savingsCents, null);
    ok(orderDraft(c, q([{ shipping: { kind: "unknown" } }, {}]))?.includes("Descartada Oferta A"));
  });
  test("reponer portes 18 € recupera A ganadora a 72", () => {
    strictEqual(compareQuotes(q([{ shipping: shippingFromInput("18") }, {}]), 72, DEFAULT_DEADLINE).winner?.id, "A");
  });
  test("ambas con portes desconocidos: ninguna elegible", () => {
    strictEqual(compareQuotes(q([{ shipping: { kind: "unknown" } }, { shipping: { kind: "unknown" } }]), 60, DEFAULT_DEADLINE).winner, null);
  });

  test("contexto del chat (fixture, sin IA): reglas, cálculo, originales y edición manual", () => {
    const quotes = q([{ shipping: { kind: "amount", cents: 2000 }, edited: ["shipping"] }, {}]);
    const ctx = buildChatContext(quotes, compareQuotes(quotes, 60, DEFAULT_DEADLINE));
    ok(ctx.includes("REGLAS DEL CÁLCULO"));
    ok(ctx.includes("Portes: 18,00 € por pedido"), "condición original del PDF");
    ok(ctx.includes("Portes incluidos."), "condición original del correo");
    ok(ctx.includes("EDITADO A MANO por el usuario (difiere de la fuente): portes"));
    ok(ctx.includes("Recomendada: Oferta B"));
    ok(ctx.includes("322,40 €"), "total recalculado con la edición");
    ok(ctx.includes("72 uds (sobrante 12)"), "explica las doce cajas de más");
  });
  test("chat: rechaza importes no calculados por el servidor", () => {
    const ctx = buildChatContext(SAMPLE_QUOTES, compareQuotes(SAMPLE_QUOTES, 60, DEFAULT_DEADLINE));
    ok(answerUsesOnlyKnownAmounts("B cuesta 270,00 € y ahorras 50,40 €.", ctx));
    ok(!answerUsesOnlyKnownAmounts("B cuesta 250,00 €.", ctx));
  });
  test("chat: el estado enviado se valida (historial y ofertas)", () => {
    ok(chatInput.safeParse({ message: "¿por qué?", history: [{ role: "user", text: "hola" }, { role: "assistant", text: "x" }], quantity: 60, deadline: DEFAULT_DEADLINE, quotes: SAMPLE_QUOTES }).success);
    ok(!chatInput.safeParse({ message: "x", history: [], quantity: 60, deadline: DEFAULT_DEADLINE, quotes: [SAMPLE_QUOTES[0]] }).success);
  });

  test("comparación propia: empieza vacía, sin heredar el ejemplo, y diagnostica lo que falta", () => {
    const qs = [blankQuote("x1", "Oferta 1", ""), blankQuote("x2", "Oferta 2", "")];
    const chk = checkRequest("", Number.NaN, "", qs);
    strictEqual(chk.ok, false); strictEqual(chk.problems.length, 3);
    deepStrictEqual(missingConditions(qs[0]!), ["nombre del proveedor", "confirmar que es el mismo artículo y especificación", "precio", "fecha de entrega"]);
    strictEqual(qs[0]!.shipping.kind, "unknown"); ok(!qs[0]!.docText);
  });
  test("comparación propia: mínimo dos ofertas con etiquetas distintas", () => {
    const a = blankQuote("x1", "Imprenta", "papel"), b = blankQuote("x2", "imprenta", "papel");
    strictEqual(checkRequest("papel", 10, "2026-12-10", [a]).ok, false);
    ok(checkRequest("papel", 10, "2026-12-10", [a, b]).problems.includes("Las etiquetas de las ofertas deben ser distintas."));
  });
  test("comparación propia (papel A4): datos reales deciden ganador, borrador y artículo", () => {
    const base = (id: string, label: string, over: Partial<Quote>): Quote => ({ ...blankQuote(id, label, "Papel A4 80 g, caja 500 hojas"), sameItem: true, ...over });
    const qs = [
      base("p1", "Papelería Norte", { supplier: "Norte", mode: "pack", priceCents: 2500, lot: 5, shipping: { kind: "amount", cents: 600 }, deliveryDate: "2026-12-08" }),
      base("p2", "Distribuciones Sur", { supplier: "Sur", mode: "unit", priceCents: 520, lot: 1, shipping: { kind: "included" }, deliveryDate: "2026-12-07" }),
    ];
    ok(checkRequest("Papel A4 80 g, caja 500 hojas", 12, "2026-12-10", qs).ok);
    const c = compareQuotes(qs, 12, "2026-12-10");
    // Norte: 3 paquetes × 25 = 75 + 6 = 81 €; Sur: 12 × 5,20 = 62,40 €
    strictEqual(c.winner?.label, "Distribuciones Sur"); strictEqual(c.winner?.totalCents, 6240); strictEqual(c.recommendation?.savingsCents, 1860);
    const d = orderDraft(c, qs) ?? "";
    ok(d.includes("Papel A4 80 g")); ok(!/caja de cartón|Anaga|Teide/i.test(d));
  });
  test("oferta sin confirmar mismo artículo no es elegible", () => {
    strictEqual(compareQuotes(q([{ sameItem: false }, {}]), 60, DEFAULT_DEADLINE).evaluations[0]?.status, "invalid");
  });
  test("seguimiento 60→72: explicación determinista con ambos ganadores, sobrante y portes", () => {
    const t = explainChange(compareQuotes(SAMPLE_QUOTES, 60, DEFAULT_DEADLINE), compareQuotes(SAMPLE_QUOTES, 72, DEFAULT_DEADLINE));
    ok(t.startsWith("Cambia de Cartonajes Anaga a Embalajes Teide"));
    ok(t.includes("sobran 12")); ok(t.includes("portes fijos"));
    ok(t.includes("gana Cartonajes Anaga con 270,00 €, 50,40 € menos")); ok(t.includes("gana Embalajes Teide con 320,40 €, 3,60 € menos"));
    ok(t.includes("324,00 €"));
  });
  test("seguimiento con oferta ajena a cajas (papel 12→40): usa solo sus proveedores e importes", () => {
    const base = (id: string, label: string, over: Partial<Quote>): Quote => ({ ...blankQuote(id, label, "Papel A4"), sameItem: true, ...over });
    const qs = [
      base("p1", "Papelería Norte", { supplier: "Norte", mode: "pack", priceCents: 2500, lot: 5, shipping: { kind: "amount", cents: 600 }, deliveryDate: "2026-12-08" }),
      base("p2", "Distribuciones Sur", { supplier: "Sur", mode: "unit", priceCents: 520, lot: 1, shipping: { kind: "included" }, deliveryDate: "2026-12-07" }),
    ];
    const t = explainChange(compareQuotes(qs, 12, "2026-12-10"), compareQuotes(qs, 40, "2026-12-10"));
    ok(t.startsWith("Cambia de Sur a Norte")); ok(t.includes("206,00 €")); ok(t.includes("208,00 €")); ok(t.includes("sobran 3"));
    ok(!t.includes("Cartonajes") && !t.includes("Teide") && !t.includes("cajas"));
  });
  test("seguimiento sin cambio de ganador lo dice", () => {
    ok(explainChange(compareQuotes(SAMPLE_QUOTES, 60, DEFAULT_DEADLINE), compareQuotes(SAMPLE_QUOTES, 48, DEFAULT_DEADLINE)).startsWith("El proveedor no cambia"));
  });
});
