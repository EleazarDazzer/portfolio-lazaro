import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { compareQuotes, euros, orderDraft, parseEuros, shippingFromInput, shippingLabel, type Evaluation } from "@/lib/compras/compare";
import { ALT_QUANTITY, DEFAULT_DEADLINE, DEFAULT_QUANTITY, SAMPLE_EMAIL_B, SAMPLE_QUOTES, type Quote, type QuoteField } from "@/lib/compras/quotes";
import { extractQuote, getAssistantStatus } from "@/lib/compras/assistant.functions";
import { applyRead, emailReady } from "@/lib/compras/batch";
import { OwnComparison } from "./OwnComparison";
import { ChatBox, PricingDoubtNote, readLine, type ReadState } from "./shared";

const STATUS: Record<Evaluation["status"], string> = { eligible: "✓ Elegible", pending: "⏳ Pendiente", late: "✕ Fuera de plazo", unknown_cost: "? Importe desconocido", invalid: "⚠ Datos no válidos" };
const fmtDate = (d: string) => { const t = Date.parse(`${d}T12:00:00Z`); return Number.isNaN(t) ? d : new Date(t).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }); };
const toBase64 = async (f: File) => { const b = new Uint8Array(await f.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const centsText = (c: number) => (Number.isFinite(c) ? (c / 100).toFixed(2).replace(".", ",") : "");

export type AssistantMode = "ejemplo" | "propio";

export function PurchaseAssistant({ mode }: { mode: AssistantMode | undefined }) {
  const status = useServerFn(getAssistantStatus);
  const [aiEnabled, setAi] = useState<boolean | null>(null);
  // Both views stay mounted once visited, so switching never loses what was typed.
  const [seen, setSeen] = useState<Record<AssistantMode, boolean>>({ ejemplo: mode === "ejemplo", propio: mode === "propio" });
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => { status().then((s) => setAi(s.aiEnabled)).catch(() => setAi(false)); }, [status]);
  useEffect(() => { if (mode) setSeen((s) => (s[mode] ? s : { ...s, [mode]: true })); if (first.current) first.current = false; else heading.current?.focus({ preventScroll: true }); }, [mode]);
  const other: AssistantMode = mode === "propio" ? "ejemplo" : "propio";

  const entry = <section className="pa-entry" aria-labelledby="pa-entry-h">
    <h2 id="pa-entry-h" ref={heading} tabIndex={-1}>¿Qué quieres hacer?</h2>
    <div className="pa-choices">
      <Link to="/" search={{ modo: "ejemplo" }} className="pa-choice">
        <span className="pa-kicker">Demostración</span><strong>Probar el ejemplo</strong>
        <span>Dos presupuestos ficticios de cajas de cartón (PDF y correo) ya cargados. Ves la recomendación al instante.</span><span className="pa-choice-go" aria-hidden="true">Abrir ejemplo →</span>
      </Link>
      <Link to="/" search={{ modo: "propio" }} className="pa-choice">
        <span className="pa-kicker">Tus datos</span><strong>Comparar mis presupuestos</strong>
        <span>Empieza en blanco con tu artículo y de uno a seis presupuestos en PDF, correo pegado o a mano. Nada sale de tu navegador sin que lo pidas.</span><span className="pa-choice-go" aria-hidden="true">Empezar →</span>
      </Link>
    </div>
    <span className="pa-backlink">Lázaro Díaz Montelongo</span>
  </section>;

  return <>
    {!mode && entry}
    {mode && <nav className="pa-bar" aria-label="Navegación del asistente">
      <Button asChild variant="outline"><Link to="/" search={{}}><ArrowLeft aria-hidden="true" /> Volver</Link></Button>
      <h2 ref={heading} tabIndex={-1} className="pa-bar-title">{mode === "ejemplo" ? "Ejemplo: cajas de cartón" : "Mis presupuestos"}</h2>
      <Link to="/" search={{ modo: other }} className="pa-backlink">{other === "ejemplo" ? "Ver el ejemplo" : "Comparar mis presupuestos"}{seen[other] ? " (se conserva lo que hiciste)" : ""}</Link>
    </nav>}
    {seen.ejemplo && <div hidden={mode !== "ejemplo"}><ExampleComparison aiEnabled={aiEnabled} /></div>}
    {seen.propio && <div hidden={mode !== "propio"}><OwnComparison aiEnabled={aiEnabled} /></div>}
  </>;
}

function ExampleComparison({ aiEnabled }: { aiEnabled: boolean | null }) {
  const extract = useServerFn(extractQuote);
  const [quotes, setQuotes] = useState<Quote[]>(SAMPLE_QUOTES);
  const [quantity, setQuantity] = useState(DEFAULT_QUANTITY);
  const [deadline, setDeadline] = useState(DEFAULT_DEADLINE);
  const [chatKey, setChatKey] = useState(0);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [condOpen, setCondOpen] = useState(false);
  const [reads, setReads] = useState<Record<string, ReadState>>({});
  const [altPdf, setAltPdf] = useState<File | null>(null);

  const result = useMemo(() => { try { return compareQuotes(quotes, quantity, deadline); } catch { return null; } }, [quotes, quantity, deadline]);
  const rec = result?.recommendation ?? null;
  const update = (id: Quote["id"], patch: Partial<Quote>, field: QuoteField) =>
    setQuotes((qs) => qs.map((q) => (q.id === id ? { ...q, ...patch, ...(field === "mode" || field === "priceCents" || field === "lot" ? { pricingDoubt: undefined } : {}), edited: q.edited.includes(field) ? q.edited : [...q.edited, field] } : q)));

  const [applied, setApplied] = useState<Partial<Record<"A" | "B", string>>>({});
  const docKey = (id: "A" | "B", f: File | null = altPdf, t: string = pasted) => id === "A" ? (f ? `${f.name}:${f.size}:${f.lastModified}` : "muestra") : (emailReady(t) ? t.trim() : "muestra");
  const latestKey = useRef<Record<"A" | "B", string>>({ A: "muestra", B: "muestra" }); latestKey.current = { A: docKey("A"), B: docKey("B") };
  const inFlight = useRef(new Set<string>());
  /** Lee un documento y aplica la lectura al terminar, sin paso «Aplicar»; una respuesta de un documento ya sustituido se descarta. */
  async function readOne(id: "A" | "B", f: File | null = altPdf, t: string = pasted) {
    const key = docKey(id, f, t); const flight = `${id}|${key}`;
    if (inFlight.current.has(flight) || applied[id] === key) return;
    inFlight.current.add(flight);
    let payload: { kind: "text"; text: string } | { kind: "pdf"; base64: string };
    if (id === "B") payload = { kind: "text", text: key === "muestra" ? SAMPLE_EMAIL_B : t.trim() };
    else { const file = f ?? new File([await fetch("/demos/asistente-compras/presupuesto-A.pdf").then((x) => x.blob())], "a.pdf"); payload = { kind: "pdf", base64: await toBase64(file) }; }
    setReads((r) => ({ ...r, [id]: { status: "reading" } }));
    const r = await extract({ data: payload }).catch(() => ({ ok: false as const, error: "Error de conexión." })).finally(() => inFlight.current.delete(flight));
    if (latestKey.current[id] !== key) { setReads((x) => { const y = { ...x }; delete y[id]; return y; }); return; }
    if (!r.ok) { setReads((x) => ({ ...x, [id]: { status: "error", error: r.error } })); return; }
    setQuotes((qs) => qs.map((q) => (q.id === id ? applyRead(q, r.data).quote : q)));
    setApplied((x) => ({ ...x, [id]: key }));
    setReads((x) => ({ ...x, [id]: { status: "ok", data: r.data, fingerprint: key } }));
  }
  async function readPending(ids: readonly ("A" | "B")[]) {
    if (busy) return;
    setBusy("docs"); setNotice(null);
    await Promise.all(ids.map((id) => readOne(id)));
    setBusy(null);
  }
  const pasteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pastedFlag = useRef(false);
  useEffect(() => {
    if (pasteTimer.current) clearTimeout(pasteTimer.current);
    if (!aiEnabled || !emailReady(pasted)) return;
    const t = pasted;
    pasteTimer.current = setTimeout(() => { pastedFlag.current = false; void readOne("B", altPdf, t); }, pastedFlag.current ? 400 : 1500);
    return () => { if (pasteTimer.current) clearTimeout(pasteTimer.current); };
  }, [pasted, aiEnabled]); // eslint-disable-line react-hooks/exhaustive-deps
  function download() {
    if (!result) return; const txt = orderDraft(result, quotes); if (!txt) return;
    const url = URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `borrador-pedido-${result.winner?.id}-${quantity}uds.txt`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  const toggle = quantity === ALT_QUANTITY
    ? <Button variant="outline" onClick={() => setQuantity(DEFAULT_QUANTITY)}>Volver a {DEFAULT_QUANTITY} cajas</Button>
    : <Button variant="outline" onClick={() => setQuantity(ALT_QUANTITY)}>Probar con {ALT_QUANTITY} cajas</Button>;
  const fix = (id: Quote["id"]) => { setCondOpen(true); setTimeout(() => document.getElementById(`pa-ship-${id}`)?.focus(), 50); };

  return <div className="pa">
    <section className="pa-hero" aria-labelledby="pa-req">
      <div className="pa-ask"><h2 id="pa-req">Encargo</h2>
        <p className="pa-sub">Cajas de cartón 30×20×15 cm · dos presupuestos ficticios</p>
        <div className="pa-row"><label className="pa-field">Cajas necesarias<input type="number" min={1} max={10000} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(10000, Math.floor(Number(e.target.value) || 1))))} /></label>
          <label className="pa-field">Deben llegar antes del<input type="date" value={deadline} onChange={(e) => e.target.value && setDeadline(e.target.value)} /></label></div>
      </div>
      <div className="pa-rec" aria-live="polite" data-testid="recomendacion">
        {rec ? <>
          <p className="pa-kicker">Proveedor recomendado</p>
          <p className="pa-rec-name">{rec.winner.supplier} <span>· oferta {rec.winner.id}</span></p>
          <p className="pa-rec-total">{euros(rec.winner.totalCents ?? 0)} <span>{rec.winner.shipping.kind === "included" ? "portes incluidos" : `con ${shippingLabel(rec.winner.shipping)}`}</span></p>
          <dl className="pa-facts">
            <div><dt>Recibes</dt><dd>{rec.winner.units} cajas{rec.winner.surplus ? ` (+${rec.winner.surplus})` : ", sin sobrante"}</dd></div>
            <div><dt>Diferencia</dt><dd>{rec.savingsCents === null ? "Única oferta válida" : `Ahorras ${euros(rec.savingsCents)}`}</dd></div>
          </dl>
          <div className="pa-row">{toggle}</div>
          <p className="pa-why"><strong>Por qué:</strong> {rec.reason}</p>
          <Button onClick={download}>Descargar borrador de pedido</Button>
        </> : <><p className="pa-kicker">Sin recomendación</p><p className="pa-none">{result?.noOfferReason ?? "Revisa la cantidad y la fecha."}</p><div className="pa-row">{toggle}</div><Button disabled>Descargar borrador de pedido</Button></>}
      </div>
    </section>

    {result && <section className="pa-block" aria-labelledby="pa-res"><h2 id="pa-res">Comparativa</h2>
      <div className="pa-table" role="table" aria-label="Comparación de ofertas">{result.evaluations.map((e) => <div role="row" key={e.id} className="pa-tr" data-win={result.winner?.id === e.id}>
        <span role="cell"><strong>{e.supplier}</strong><br />Oferta {e.id} · {STATUS[e.status]}</span>
        <span role="cell">{e.status === "invalid" ? "—" : `${e.units} cajas${e.surplus ? ` (+${e.surplus})` : ""}`}</span>
        <span role="cell" className="pa-total">{e.totalCents === null ? (e.status === "invalid" ? "—" : <>{euros(e.goodsCents)}<small> + portes ?</small></>) : euros(e.totalCents)}</span>
        <span role="cell" className="pa-reason">Llega el {fmtDate(e.deliveryDate)} · {e.reason}{(e.status === "unknown_cost" || e.status === "invalid") && <> <button type="button" className="pa-link" onClick={() => fix(e.id)}>Corregir oferta {e.id}</button></>}</span></div>)}</div>
    </section>}

    <details className="pa-block pa-details" open={condOpen} onToggle={(e) => setCondOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Condiciones de las ofertas (editables)</summary>
      <div className="pa-grid">{quotes.map((q) => <fieldset key={q.id} className="pa-card"><legend>Oferta {q.id}</legend>
        <p className="pa-src">Fuente: {q.source}{q.edited.length ? ` · editado a mano: ${q.edited.length} campo${q.edited.length > 1 ? "s" : ""}` : ""}</p>
        <PricingDoubtNote q={q} onResolve={(mode) => update(q.id, { mode }, "mode")} />
        <label className="pa-field">Proveedor<input value={q.supplier} onChange={(e) => update(q.id, { supplier: e.target.value }, "supplier")} /></label>
        <label className="pa-field">Tipo de precio<select value={q.mode} onChange={(e) => update(q.id, { mode: e.target.value as Quote["mode"] }, "mode")}><option value="pack">Por paquete</option><option value="unit">Por unidad</option></select></label>
        <label className="pa-field">Precio {q.mode === "pack" ? "por paquete" : "por unidad"} (€)<input inputMode="decimal" defaultValue={centsText(q.priceCents)} key={`p${q.priceCents}`} onBlur={(e) => { const c = parseEuros(e.target.value); update(q.id, { priceCents: c ?? Number.NaN }, "priceCents"); }} /></label>
        <label className="pa-field">{q.mode === "pack" ? "Unidades por paquete" : "Múltiplo de pedido"}<input type="number" min={1} value={q.lot} onChange={(e) => update(q.id, { lot: Number(e.target.value) }, "lot")} /></label>
        <label className="pa-field">Portes<select value={q.shipping.kind} onChange={(e) => { const k = e.target.value; update(q.id, { shipping: k === "included" ? { kind: "included" } : k === "unknown" ? { kind: "unknown" } : q.shipping.kind === "amount" ? q.shipping : { kind: "amount", cents: Number.NaN } }, "shipping"); }}>
          <option value="included">Incluidos</option><option value="amount">Importe confirmado</option><option value="unknown">Pendientes (importe desconocido)</option></select></label>
        {q.shipping.kind !== "included" && <label className="pa-field">Importe de portes (€){q.shipping.kind === "unknown" && <span className="pa-warn"> · vacío = desconocido</span>}
          <input id={`pa-ship-${q.id}`} inputMode="decimal" placeholder="Desconocido" defaultValue={q.shipping.kind === "amount" ? centsText(q.shipping.cents) : ""} key={`s${q.shipping.kind}${q.shipping.kind === "amount" ? q.shipping.cents : ""}`}
            onBlur={(e) => update(q.id, { shipping: shippingFromInput(e.target.value) }, "shipping")} /></label>}
        <label className="pa-field">Fecha de entrega<input type="date" value={q.deliveryDate} onChange={(e) => update(q.id, { deliveryDate: e.target.value }, "deliveryDate")} /></label>
        <label className="pa-check"><input type="checkbox" checked={q.pending} onChange={(e) => update(q.id, { pending: e.target.checked }, "pending")} /> Pendiente de confirmar</label>
      </fieldset>)}</div>
      <Button variant="link" onClick={() => { setQuotes(SAMPLE_QUOTES); setQuantity(DEFAULT_QUANTITY); setDeadline(DEFAULT_DEADLINE); setChatKey((k) => k + 1); setNotice(null); setReads({}); setAltPdf(null); setPasted(""); }}>Restaurar datos de ejemplo</Button>
    </details>

    <section className="pa-block" aria-labelledby="pa-docs"><h2 id="pa-docs">Documentos</h2>
      <p className="pa-mode" role="status">{aiEnabled === null ? "Comprobando IA…" : aiEnabled ? "IA activa (Gemini): lee documentos y responde con el cálculo validado del servidor; nunca pone importes." : "Modo demostración sin IA: datos precargados de los documentos y cálculo manual. El «Por qué» de arriba lo genera la función fija, no una IA; no hay chat en este modo."}</p>
      <div className="pa-grid">{quotes.map((q) => <div key={q.id} className="pa-card"><p><strong>Oferta {q.id}</strong> · {q.id === "A" ? (altPdf ? `PDF ${altPdf.name}` : "PDF") : (pasted.trim() ? "correo pegado" : "correo")}</p>
        <p className="pa-doc-links">{q.id === "A" ? <a href="/demos/asistente-compras/presupuesto-A.pdf" target="_blank" rel="noopener">Ver PDF de ejemplo</a> : <a href="/demos/asistente-compras/correo-B.txt" target="_blank" rel="noopener">Ver texto del correo</a>}</p>
        {aiEnabled && <label className="pa-field">Sustituir por otro {q.id === "A" ? "PDF (máx. 1 MB)" : "correo"}
          {q.id === "A" ? <input type="file" accept="application/pdf" disabled={busy !== null} onChange={(e) => { const f = e.target.files?.[0] ?? null; if (f && f.size > 1_000_000) { setNotice("El PDF supera 1 MB."); return; } setAltPdf(f); setReads((x) => { const y = { ...x }; delete y.A; return y; }); if (f) void readOne("A", f); }} />
          : <textarea rows={3} maxLength={6000} placeholder="Pega aquí un correo" value={pasted} onPaste={() => { pastedFlag.current = true; }} onChange={(e) => { setPasted(e.target.value); setReads((x) => { const y = { ...x }; delete y.B; return y; }); }} />}</label>}
        {aiEnabled && <p className="pa-sub">Al {q.id === "A" ? "elegir otro PDF" : "pegar un correo completo"} se envía ese documento a Gemini y la oferta se rellena sola.</p>}
        {(() => { const rs = reads[q.id]; return rs?.status === "reading" ? <p className="pa-sub" role="status">Leyendo con Gemini…</p>
          : rs?.status === "error" ? <div className="pa-err" role="alert">No se pudo leer: {rs.error} <Button type="button" size="sm" variant="outline" onClick={() => void readOne(q.id as "A" | "B")}>Reintentar lectura</Button></div>
          : rs?.status === "ok" ? <details className="pa-refs"><summary>✓ Rellenada con Gemini · fuente y detalles</summary><p>{readLine(rs.data)}</p><p>Citas: {rs.data.references.map((x) => `«${x}»`).join(" ")}</p>{rs.data.warnings.map((w) => <p key={w} className="pa-warn">⚠ {w}</p>)}</details> : null; })()}
      </div>)}</div>
      {aiEnabled && (() => { const pendingIds = (["A", "B"] as const).filter((id) => !reads[id] && applied[id] !== docKey(id));
        return pendingIds.length > 0 && <div className="pa-action"><Button disabled={busy !== null} onClick={() => void readPending(pendingIds)}>{busy ? "Leyendo documentos…" : pendingIds.length === 2 ? "Leer los documentos de ejemplo con Gemini" : `Leer la oferta ${pendingIds[0]} con Gemini`}</Button>
        <p className="pa-sub">Opcional: los datos ya están precargados. Al terminar, las ofertas se rellenan solas.</p></div>; })()}
      {aiEnabled && <ChatBox key={chatKey} quotes={quotes} quantity={quantity} deadline={deadline} onQuantity={setQuantity} onDeadline={setDeadline} placeholder="¿Por qué me recomiendas comprar doce cajas de más? · ¿y si fueran 72?" />}
      {notice && <p className="pa-notice" role="alert">{notice}</p>}
    </section>
  </div>;
}
