import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { checkRequest, missingConditions, compareQuotes, euros, orderDraft, parseEuros, shippingFromInput, shippingLabel, type Evaluation } from "@/lib/compras/compare";
import { blankQuote, type Quote, type QuoteField } from "@/lib/compras/quotes";
import { extractQuote, type Extracted } from "@/lib/compras/assistant.functions";
import { SENDABLE, emailReady, readStillCurrent, suggestProduct, applyRead, docFingerprint, offerPhase, offerValidation, planOffer, primaryLabel, type Phase, type DocInfo, type Method, type Plan } from "@/lib/compras/batch";
import { ChatBox, PricingDoubtNote, readLine, centsText, downloadText, fmtDate, toBase64, type ReadState } from "./shared";

const STATUS: Record<Evaluation["status"], string> = { eligible: "✓ Elegible", pending: "⏳ Pendiente", late: "✕ Fuera de plazo", unknown_cost: "? Importe desconocido", invalid: "⚠ Faltan datos" };
const PHASE_TEXT: Record<Phase, string> = { ignore: "Vacía · no cuenta", manual: "Datos manuales · no se envía", pending: "Esperando el documento completo · se leerá al elegirlo o pegarlo", reading: "Leyendo con Gemini… la ficha se rellenará sola", review: "Leída", error: "Error de lectura · pulsa Reintentar", changed: "Documento cambiado · se volverá a leer", done: "✓ Ficha rellenada con Gemini · revisa y corrige si hace falta" };
const FIELD_NAME: Record<QuoteField, string> = { supplier: "proveedor", mode: "tipo de precio", priceCents: "precio", lot: "lote", shipping: "portes", deliveryDate: "fecha", pending: "pendiente" };
let seq = 0;
const newId = () => `o${Date.now().toString(36)}${(seq++).toString(36)}`;
const fresh = (product: string) => [blankQuote(newId(), "Oferta 1", product)];
type Pdf = { url: string; name: string; file: File };

type Filled = { data: Extracted; kept: string[] };
type Draft = { product: string; qtyText: string; deadline: string; quotes: Quote[]; methods: Record<string, Method>; pdfs: Record<string, Pdf>; processed: Record<string, string>; reads: Record<string, ReadState>; filled: Record<string, Filled>; analyzed: boolean; attemptedIds: string[]; invalidAmounts: Record<string, QuoteField[]> };
// Session draft kept in memory so leaving the page or switching to the example never loses typed data, chosen PDFs or readings.
let draft: Draft | null = null;

export function OwnComparison({ aiEnabled }: { aiEnabled: boolean | null }) {
  const extract = useServerFn(extractQuote);
  const [product, setProduct] = useState(() => draft?.product ?? "");
  const [qtyText, setQtyText] = useState(() => draft?.qtyText ?? "");
  const [deadline, setDeadline] = useState(() => draft?.deadline ?? "");
  const [quotes, setQuotes] = useState<Quote[]>(() => draft?.quotes ?? fresh(""));
  const [methods, setMethods] = useState<Record<string, Method>>(() => draft?.methods ?? {});
  const [pdfs, setPdfs] = useState<Record<string, Pdf>>(() => draft?.pdfs ?? {});
  /** Huella del documento cuya lectura se aplicó: no se vuelve a enviar mientras no cambie. */
  const [processed, setProcessed] = useState<Record<string, string>>(() => draft?.processed ?? {});
  // Una lectura en curso no sobrevive a salir de la página: al volver queda como pendiente con reintento explícito.
  const [reads, setReads] = useState<Record<string, ReadState>>(() => Object.fromEntries(Object.entries(draft?.reads ?? {}).filter(([, v]) => v.status !== "reading")));
  const [filled, setFilled] = useState<Record<string, Filled>>(() => draft?.filled ?? {});
  const inFlight = useRef(new Set<string>());
  const [analyzed, setAnalyzed] = useState(() => draft?.analyzed ?? false);
  const [attemptedIds, setAttemptedIds] = useState<string[]>(() => draft?.attemptedIds ?? []);
  const [invalidAmounts, setInvalidAmounts] = useState<Record<string, QuoteField[]>>(() => draft?.invalidAmounts ?? {});
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [productDraft, setProductDraft] = useState<string | null>(null);
  const localRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const [focusTo, setFocusTo] = useState<"local" | "result" | null>(null);
  const [localOpen, setLocalOpen] = useState(false);
  useEffect(() => { if (!focusTo) return; const el = focusTo === "local" ? localRef.current ?? resultRef.current : resultRef.current; el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: "start", behavior: "smooth" }); setFocusTo(null); });
  useEffect(() => { draft = { product, qtyText, deadline, quotes, methods, pdfs, processed, reads, filled, analyzed, attemptedIds, invalidAmounts }; }, [product, qtyText, deadline, quotes, methods, pdfs, processed, reads, filled, analyzed, attemptedIds, invalidAmounts]);
  const hasData = Boolean(product.trim() || qtyText.trim() || deadline || Object.keys(pdfs).length || quotes.some((q) => q.supplier.trim() || q.docText.trim() || Number.isFinite(q.priceCents)));
  useEffect(() => { if (!hasData) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h); }, [hasData]);

  const qtyBad = qtyText.trim() !== "" && !/^\d+$/.test(qtyText.trim()) || qtyText.trim() === "0";
  const quantity = /^\d+$/.test(qtyText.trim()) ? Number(qtyText) : Number.NaN;
  const method = (id: string): Method => methods[id] ?? "manual";
  const info = (id: string): DocInfo => { const p = pdfs[id]; return { method: method(id), pdf: p ? { name: p.name, size: p.file.size, lastModified: p.file.lastModified } : undefined }; };
  const ai = aiEnabled === true;
  const plans = Object.fromEntries(quotes.map((q) => [q.id, planOffer(q, info(q.id), processed[q.id], ai)])) as Record<string, Plan>;
  const activeQuotes = quotes.filter((q) => plans[q.id] !== "ignore");
  const n = activeQuotes.length;
  const calculationAttempted = analyzed && activeQuotes.every((q) => attemptedIds.includes(q.id));
  const phases = Object.fromEntries(quotes.map((q) => [q.id, offerPhase(plans[q.id], reads[q.id] as never, docFingerprint(q, info(q.id)))])) as Record<string, Phase>;
  const toSend = activeQuotes.filter((q) => SENDABLE.includes(phases[q.id]));
  const inReview = activeQuotes.filter((q) => phases[q.id] === "review");
  const anyReading = Object.values(reads).some((r) => r.status === "reading");
  const reviewIds = inReview.map((q) => q.id);
  const errorIds = activeQuotes.filter((q) => reads[q.id]?.status === "error").map((q) => q.id);
  const withProduct = useMemo(() => activeQuotes.map((q) => ({ ...q, product })), [quotes, product, methods, pdfs, processed, ai]); // eslint-disable-line react-hooks/exhaustive-deps
  const check = checkRequest(product, quantity, deadline, withProduct, 1);
  const result = useMemo(() => (check.ok ? compareQuotes(withProduct, quantity, deadline) : null), [check.ok, withProduct, quantity, deadline]);
  const rec = result?.recommendation ?? null;
  const unread = toSend.map((q) => q.label || "oferta sin etiqueta");

  const patch = (id: string, p: Partial<Quote>, field?: QuoteField) => setQuotes((qs) => qs.map((q) => q.id === id
    ? { ...q, ...p, ...(field === "mode" || field === "priceCents" || field === "lot" ? { pricingDoubt: undefined } : {}), edited: field && q.source !== "entrada manual" && !q.edited.includes(field) ? [...q.edited, field] : q.edited } : q));
  const clearRead = (id: string) => setReads((r) => { const x = { ...r }; delete x[id]; return x; });
  function checkAmount(id: string, field: QuoteField, text: string) {
    const invalid = text.trim() !== "" && !Number.isFinite(parseEuros(text));
    setInvalidAmounts((x) => ({ ...x, [id]: [...(x[id] ?? []).filter((f) => f !== field), ...(invalid ? [field] : [])] }));
  }
  function setMethod(id: string, m: Method) {
    setMethods((x) => ({ ...x, [id]: m })); clearRead(id);
    const pdf = pdfs[id];
    patch(id, m === "manual" ? { source: "entrada manual", docLabel: "entrada manual", docText: "" }
      : m === "email" ? { source: "correo pegado", docLabel: "correo pegado" }
      : { source: "PDF local", docLabel: pdf ? `PDF ${pdf.name}` : "PDF local", docText: "" });
  }
  function pickPdf(id: string, f: File | undefined) {
    if (!f) return;
    const fp = `pdf:${f.name}:${f.size}:${f.lastModified}`;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) { setNotice("Elige un archivo PDF."); return; }
    setPdfs((x) => { const old = x[id]; if (old) URL.revokeObjectURL(old.url); return { ...x, [id]: { url: URL.createObjectURL(f), name: f.name, file: f } }; });
    clearRead(id); patch(id, { source: "PDF local", docLabel: `PDF ${f.name}`, docText: "" });
    latest.current = { ...latest.current, pdfs: { ...latest.current.pdfs, [id]: { url: "", name: f.name, file: f } }, methods: { ...latest.current.methods, [id]: "pdf" } };
    void readDoc(id, { kind: "pdf", file: f }, fp);
  }
  function removeOffer(id: string) {
    const p = pdfs[id]; if (p) URL.revokeObjectURL(p.url);
    setQuotes((qs) => qs.filter((q) => q.id !== id)); clearRead(id); setFilled((x) => { const y = { ...x }; delete y[id]; return y; });
  }
  function reset() {
    Object.values(pdfs).forEach((p) => URL.revokeObjectURL(p.url));
    setPdfs({}); setMethods({}); setProduct(""); setQtyText(""); setDeadline(""); setQuotes(fresh("")); setReads({}); setFilled({}); setProcessed({}); setAnalyzed(false); setAttemptedIds([]); setInvalidAmounts({}); setNotice(null); setConfirmReset(false);
  }
  const latest = useRef({ quotes, pdfs, methods, processed }); latest.current = { quotes, pdfs, methods, processed };
  const mounted = useRef(true); useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const currentFp = (id: string) => { const L = latest.current; const q = L.quotes.find((x) => x.id === id); if (!q) return null; const p = L.pdfs[id]; return docFingerprint(q, { method: L.methods[id] ?? "manual", pdf: p ? { name: p.name, size: p.file.size, lastModified: p.file.lastModified } : undefined }); };
  /** Lee UN documento en cuanto se elige o se pega y rellena la ficha al terminar; nunca dos veces el mismo documento. */
  async function readDoc(id: string, src: { kind: "pdf"; file: File } | { kind: "text"; text: string }, fp: string) {
    if (!ai) return;
    const key = `${id}|${fp}`;
    if (inFlight.current.has(key) || latest.current.processed[id] === fp) return;
    if (src.kind === "pdf" && src.file.size > 1_000_000) { setReads((r) => ({ ...r, [id]: { status: "error", error: "El PDF supera 1 MB: transcribe los datos a mano." } })); return; }
    inFlight.current.add(key);
    setReads((r) => ({ ...r, [id]: { status: "reading" } }));
    const payload = src.kind === "text" ? { kind: "text" as const, text: src.text.slice(0, 6000) } : { kind: "pdf" as const, base64: await toBase64(src.file) };
    const res = await extract({ data: payload }).catch(() => ({ ok: false as const, error: "Error de conexión." })).finally(() => inFlight.current.delete(key));
    if (!readStillCurrent(fp, currentFp(id), mounted.current)) return; // documento cambiado o quitado: la respuesta antigua se descarta
    if (!res.ok) { setReads((r) => ({ ...r, [id]: { status: "error", error: res.error } })); return; }
    const base = latest.current.quotes.find((q) => q.id === id);
    const kept = base ? applyRead(base, res.data).kept.map((f) => FIELD_NAME[f]) : [];
    setQuotes((qs) => qs.map((q) => (q.id === id ? applyRead(q, res.data).quote : q)));
    setProcessed((p) => ({ ...p, [id]: fp }));
    setFilled((f) => ({ ...f, [id]: { data: res.data, kept } }));
    clearRead(id);
  }
  function retry(id: string) {
    const q = latest.current.quotes.find((x) => x.id === id); const fp = currentFp(id); if (!q || !fp) return;
    const p = pdfs[id]; clearRead(id);
    if (method(id) === "pdf" && p) void readDoc(id, { kind: "pdf", file: p.file }, fp);
    else if (method(id) === "email") void readDoc(id, { kind: "text", text: q.docText }, fp);
  }
  // Correo pegado: una lectura cuando el texto deja de cambiar y parece completo (pausa corta tras pegar, más larga al teclear).
  const pasted = useRef<Record<string, boolean>>({});
  const timers = useRef<Record<string, { fp: string; t: ReturnType<typeof setTimeout> }>>({});
  useEffect(() => {
    for (const q of quotes) {
      const fp = method(q.id) === "email" && ai && emailReady(q.docText) ? currentFp(q.id) : null;
      const cur = timers.current[q.id];
      if (cur && cur.fp === fp) continue;
      if (cur) { clearTimeout(cur.t); delete timers.current[q.id]; }
      if (!fp || processed[q.id] === fp || reads[q.id]) continue;
      const text = q.docText; const id = q.id;
      timers.current[id] = { fp, t: setTimeout(() => { delete timers.current[id]; pasted.current[id] = false; void readDoc(id, { kind: "text", text }, fp); }, pasted.current[id] ? 400 : 1500) };
    }
  }, [quotes, methods, ai, processed, reads]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { Object.values(timers.current).forEach((x) => clearTimeout(x.t)); }, []);
  /** El botón principal solo calcula en el navegador: nunca lee ni envía documentos. */
  function primary() { setNotice(null); setAttemptedIds(activeQuotes.map((q) => q.id)); setAnalyzed(true); setLocalOpen(!check.ok || needsSame.length > 0); setFocusTo(check.ok && !needsSame.length ? "result" : "local"); }

  // Paso local tras aplicar lecturas: todo lo que falta, junto, sin volver a enviar nada.
  const offerGaps = activeQuotes.map((q) => ({ q, miss: missingConditions({ ...q, product: product || "x", sameItem: true }) }));
  const needsSame = activeQuotes.filter((q) => !q.sameItem);
  const readsPending = errorIds.length > 0 || anyReading || toSend.length > 0;
  const showLocal = calculationAttempted && n > 0 && !readsPending && (localOpen || !check.ok || needsSame.length > 0);
  const wasLocal = useRef(false);
  useEffect(() => { if (wasLocal.current && !showLocal && (document.activeElement === document.body || !document.activeElement)) setFocusTo("result"); wasLocal.current = showLocal; });
  const asked = useRef<{ product: boolean; qty: boolean; date: boolean } | null>(null);
  if (!showLocal) asked.current = null;
  else if (!asked.current) asked.current = { product: !product.trim(), qty: !(Number.isInteger(quantity) && quantity > 0), date: !deadline };
  const ask = asked.current ?? { product: false, qty: false, date: false };
  const proposed = productDraft ?? suggestProduct(product, activeQuotes);
  const reqGaps = check.problems.filter((p) => !/artículo|unidades|fecha/.test(p));
  function calcLocal() {
    if (!product.trim() && proposed.trim()) setProduct(proposed.trim());
    const ready = checkRequest(product.trim() || proposed.trim(), quantity, deadline, withProduct, 1).ok && !needsSame.length;
    setProductDraft(null); setAnalyzed(true); setLocalOpen(!ready); setFocusTo(ready ? "result" : "local");
  }
  const localStep = <div className="pa-rec pa-local" data-testid="paso-local" ref={localRef} tabIndex={-1} aria-labelledby="pa-local-t">
    <p className="pa-kicker" id="pa-local-t">Completa estos datos para calcular · no se envía nada a Gemini</p>
    {ask.product && <label className="pa-field">Artículo y especificación{proposed && <span className="pa-sub"> · propuesto a partir de las lecturas; edítalo si hace falta</span>}
      <input value={product.trim() ? product : proposed} maxLength={160} onChange={(e) => { if (product.trim()) setProduct(e.target.value); else setProductDraft(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); calcLocal(); } }} /></label>}
    {ask.qty && <label className="pa-field">Unidades necesarias<input inputMode="numeric" value={qtyText} aria-invalid={qtyBad || undefined} onChange={(e) => setQtyText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); calcLocal(); } }} />{qtyBad && <span className="pa-err">Escribe un número entero mayor que 0.</span>}</label>}
    {ask.date && <label className="pa-field">Deben llegar antes del<input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label>}
    {needsSame.length > 0 || activeQuotes.some((q) => q.readProduct) ? <fieldset className="pa-same"><legend>¿Son el mismo artículo?{(proposed || product) && ` Se comparan como «${(product || proposed).trim()}».`}</legend>
      <ul className="pa-list">{activeQuotes.map((q) => <li key={q.id}><label className="pa-check"><input type="checkbox" checked={q.sameItem} onChange={(e) => patch(q.id, { sameItem: e.target.checked })} /> <span><strong>{q.label}</strong>{q.supplier ? ` · ${q.supplier}` : ""}: {q.readProduct ? `«${q.readProduct}» (leído del documento)` : "artículo no leído, datos manuales"}</span></label></li>)}</ul>
      {needsSame.length > 1 && <Button type="button" variant="outline" size="sm" onClick={() => setQuotes((qs) => qs.map((q) => activeQuotes.some((a) => a.id === q.id) ? { ...q, sameItem: true } : q))}>Aceptar todas como el mismo artículo</Button>}
      <p className="pa-sub">Si alguna no es equivalente, déjala sin marcar: no se recomendará. También puedes quitarla o corregirla en su ficha.</p>
    </fieldset> : null}
    {offerGaps.filter((g) => g.miss.length).map((g) => <p key={g.q.id} className="pa-err">{g.q.label}: falta {g.miss.join(", ")}. <a href={`#pa-offer-${g.q.id}`}>Corregir en su ficha</a></p>)}
    {reqGaps.map((p) => <p key={p} className="pa-err">{p}</p>)}
    <Button type="button" onClick={calcLocal} disabled={!(product.trim() || proposed.trim()) || !(Number.isInteger(quantity) && quantity > 0) || !deadline}>Calcular con los datos leídos</Button>
  </div>;

  const sendLine = !ai ? "Lectura manual: sin IA configurada. Abre el PDF o pega el correo y transcribe los datos en la ficha; nada sale de tu navegador."
    : anyReading ? "Leyendo documentos con Gemini… puedes calcular cuando terminen. Este botón no envía nada."
    : "Calcula en tu navegador con los datos de las fichas; no envía nada a Gemini.";

  return <div className="pa" data-testid="comparacion-propia">
    <div className="pa-ask"><h2>Tu comparación</h2>
      <p className="pa-sub">Empieza en blanco: no se usa ningún dato del ejemplo. Lo que escribes y los PDF que eliges se quedan en tu navegador{ai ? " salvo el PDF que elijas o el correo que pegues en una ficha (se envía a Gemini al momento para rellenarla) y las preguntas que envíes" : ""}.</p>
      <label className="pa-field">Artículo y especificación<input value={product} maxLength={160} onChange={(e) => setProduct(e.target.value)} placeholder="Ej.: papel A4 80 g, caja de 500 hojas" /></label>
      <div className="pa-row"><label className="pa-field">Unidades necesarias<input inputMode="numeric" value={qtyText} aria-invalid={qtyBad || undefined} aria-describedby={qtyBad ? "pa-qty-err" : undefined} onChange={(e) => setQtyText(e.target.value)} />{qtyBad && <span id="pa-qty-err" className="pa-err">Escribe un número entero mayor que 0.</span>}</label>
        <label className="pa-field">Deben llegar antes del<span className="pa-sub"> · tu plazo, no el del proveedor</span><input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label></div>
      {hasData && (confirmReset
        ? <div className="pa-confirm" role="alert"><p>¿Descartar todo lo que has escrito y los PDF elegidos? No se puede deshacer.</p><div className="pa-row"><Button variant="destructive" onClick={reset}>Sí, empezar de cero</Button><Button variant="outline" autoFocus onClick={() => setConfirmReset(false)}>Cancelar</Button></div></div>
        : <div className="pa-row"><Button variant="outline" onClick={() => setConfirmReset(true)}>Empezar de cero</Button></div>)}
    </div>

    <section className="pa-block" aria-labelledby="pa-own-offers"><h2 id="pa-own-offers">Presupuestos ({n} con datos{quotes.length > n ? `, ${quotes.length - n} vacía${quotes.length - n === 1 ? "" : "s"}` : ""})</h2>
      {quotes.map((q) => { const m = method(q.id); const pdf = pdfs[q.id]; const rs = reads[q.id]; return <fieldset key={q.id} id={`pa-offer-${q.id}`} className="pa-card pa-offer" aria-label={q.label || "Oferta sin etiqueta"}>
        <legend>{q.label || "Oferta sin etiqueta"}</legend>
        <div className="pa-offer-doc">
          <p className="pa-sub" data-testid="estado-oferta" role="status">{PHASE_TEXT[phases[q.id]]}</p>
          <div className="pa-row"><label className="pa-field">Etiqueta<input value={q.label} maxLength={60} onChange={(e) => patch(q.id, { label: e.target.value })} /></label>
            {quotes.length > 1 && <Button variant="outline" size="sm" onClick={() => removeOffer(q.id)}>Quitar oferta</Button>}</div>
          <div className="pa-methods" role="radiogroup" aria-label={`Cómo aportas ${q.label}`}>
            {(["pdf", "email", "manual"] as const).map((k) => <label key={k} className="pa-check"><input type="radio" name={`m-${q.id}`} checked={m === k} onChange={() => setMethod(q.id, k)} /> {k === "pdf" ? "PDF" : k === "email" ? "Pegar correo" : "Entrada manual"}</label>)}
          </div>
          {m !== "manual" && <p className="pa-sub" data-testid="aviso-envio">{ai ? `Al ${m === "pdf" ? "elegir un PDF" : "pegar el correo"}, ese documento se envía a Gemini para rellenar la ficha al momento. Si no quieres enviarlo, elige «Entrada manual».` : "Sin IA configurada: el documento no sale de tu navegador; transcribe los datos en la ficha."}</p>}
          {m === "pdf" && <>
            <label className="pa-field">Archivo PDF<input type="file" accept="application/pdf,.pdf" onChange={(e) => pickPdf(q.id, e.target.files?.[0])} /></label>
            {pdf && <><object className="pa-pdf" data={pdf.url} type="application/pdf" aria-label={`Vista de ${pdf.name}`}><p>Tu navegador no muestra el PDF aquí.</p></object>
              <a href={pdf.url} target="_blank" rel="noopener">Abrir {pdf.name} en otra pestaña</a></>}
          </>}
          {m === "email" && <label className="pa-field">Texto del correo (se conserva visible para revisar la lectura)<textarea rows={8} maxLength={6000} value={q.docText} onPaste={() => { pasted.current[q.id] = true; }} onChange={(e) => { patch(q.id, { docText: e.target.value }); clearRead(q.id); }} /></label>}
          {rs?.status === "error" && <div className="pa-err" role="alert">No se pudo leer: {rs.error} <Button type="button" size="sm" variant="outline" onClick={() => retry(q.id)}>Reintentar lectura</Button></div>}
          {phases[q.id] === "pending" && ai && m !== "manual" && !rs && (m === "pdf" ? pdf : true) && <p className="pa-sub">{m === "email" && !emailReady(q.docText) ? "Pega el correo completo con precio y condiciones; se leerá solo." : <Button type="button" size="sm" variant="outline" onClick={() => retry(q.id)}>Leer este documento con Gemini</Button>}</p>}
          {filled[q.id] && phases[q.id] === "done" && <details className="pa-refs" data-testid="detalle-lectura"><summary>Fuente y detalles de la lectura</summary>
            <p>{readLine(filled[q.id]!.data)}</p><p>Artículo leído: «{filled[q.id]!.data.product}» · Citas: {filled[q.id]!.data.references.map((x) => `«${x}»`).join(" ")}</p>
            {(filled[q.id]!.data.notes ?? []).map((x) => <p key={x}>ℹ {x}</p>)}
            {filled[q.id]!.data.warnings.map((w) => <p key={w} className="pa-warn">⚠ {w}</p>)}</details>}
          {filled[q.id] && phases[q.id] === "done" && filled[q.id]!.kept.length > 0 && <p className="pa-warn">Se conservan tus correcciones a mano: {filled[q.id]!.kept.join(", ")}.</p>}
          {m === "manual" && <p className="pa-sub">Escribe las condiciones directamente en la ficha.</p>}
        </div>
        <div className="pa-offer-fields">
          {(() => { const miss = offerValidation(q, attemptedIds, phases[q.id] ?? "ignore", invalidAmounts[q.id]); return miss.length ? <p className="pa-err" id={`pa-miss-${q.id}`}>Falta o no es válido: {miss.join(", ")}.</p> : null; })()}
          <PricingDoubtNote q={q} onResolve={(mode) => patch(q.id, { mode }, "mode")} />
          <label className="pa-field">Proveedor<input value={q.supplier} maxLength={120} onChange={(e) => patch(q.id, { supplier: e.target.value }, "supplier")} /></label>
          <label className="pa-field">Tipo de precio<select value={q.mode} onChange={(e) => patch(q.id, { mode: e.target.value as Quote["mode"] }, "mode")}><option value="unit">Por unidad</option><option value="pack">Por paquete</option></select></label>
          <label className="pa-field">Precio {q.mode === "pack" ? "por paquete" : "por unidad"} (€)<input inputMode="decimal" defaultValue={centsText(q.priceCents)} key={`p${q.id}${q.priceCents}`} onBlur={(e) => { checkAmount(q.id, "priceCents", e.target.value); patch(q.id, { priceCents: parseEuros(e.target.value) ?? Number.NaN }, "priceCents"); }} /></label>
          <label className="pa-field">{q.mode === "pack" ? "Unidades por paquete" : "Múltiplo de pedido (1 si no hay)"}<input type="number" min={1} value={Number.isFinite(q.lot) ? q.lot : ""} onChange={(e) => patch(q.id, { lot: e.target.value === "" ? Number.NaN : Number(e.target.value) }, "lot")} /></label>
          <label className="pa-field">Portes<select value={q.shipping.kind} onChange={(e) => { const k = e.target.value; patch(q.id, { shipping: k === "included" ? { kind: "included" } : k === "unknown" ? { kind: "unknown" } : q.shipping.kind === "amount" ? q.shipping : { kind: "amount", cents: Number.NaN } }, "shipping"); }}>
            <option value="unknown">Pendientes (desconocidos)</option><option value="included">Incluidos</option><option value="amount">Importe confirmado</option></select></label>
          {q.shipping.kind !== "included" && <label className="pa-field">Importe de portes (€)<input aria-label={`Importe de portes de ${q.label}`} inputMode="decimal" placeholder="Desconocido" defaultValue={q.shipping.kind === "amount" ? centsText(q.shipping.cents) : ""} key={`s${q.id}${q.shipping.kind}${q.shipping.kind === "amount" ? q.shipping.cents : ""}`} onBlur={(e) => { checkAmount(q.id, "shipping", e.target.value); patch(q.id, { shipping: shippingFromInput(e.target.value) }, "shipping"); }} /></label>}
          <label className="pa-field">Fecha de entrega ofertada<input type="date" value={q.deliveryDate} onChange={(e) => patch(q.id, { deliveryDate: e.target.value }, "deliveryDate")} /></label>
          <label className="pa-check"><input type="checkbox" checked={q.pending} onChange={(e) => patch(q.id, { pending: e.target.checked }, "pending")} /> Pendiente de confirmar</label>
        </div>
      </fieldset>; })}
      {quotes.length < 6 ? <Button variant="outline" onClick={() => setQuotes((qs) => [...qs, blankQuote(newId(), `Oferta ${qs.length + 1}`, product)])}>Añadir oferta</Button> : <p className="pa-sub">Máximo 6 ofertas.</p>}

      <div className="pa-action" data-testid="accion-principal">
        <Button size="lg" type="button" disabled={n === 0} onClick={primary}>{primaryLabel(n)}</Button>
        <p className="pa-sub" id="pa-send-line">{n === 0 ? "Aporta un documento o escribe datos en una oferta para empezar." : sendLine}</p>
      </div>
      {notice && <p className="pa-notice" role="alert">{notice}</p>}
    </section>

    <section className="pa-block" aria-labelledby="pa-own-res"><h2 id="pa-own-res" ref={resultRef} tabIndex={-1}>Resultado</h2>
      {!calculationAttempted ? <div className="pa-rec" data-testid="diagnostico"><p className="pa-kicker">{anyReading ? "Leyendo presupuestos" : "Listo para empezar"}</p><p className="pa-none">{anyReading ? "Las fichas se rellenarán al terminar la lectura." : `Pulsa «${primaryLabel(n)}» cuando quieras calcular con tus datos.`}</p></div>
      : showLocal ? localStep
      : !check.ok ? <div className="pa-rec" data-testid="diagnostico"><p className="pa-kicker">Aún no se puede {n > 1 ? "comparar" : "analizar"}</p><ul className="pa-list">{check.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
      : !analyzed ? <div className="pa-rec" data-testid="diagnostico"><p className="pa-kicker">Listo para empezar</p><p className="pa-none">Pulsa «{primaryLabel(n)}» para ver el resultado.</p></div>
      : result && (unread.length || anyReading || errorIds.length) ? <div className="pa-rec" data-testid="provisional"><p className="pa-kicker">Sin ganadora todavía</p>
          <p className="pa-none">Faltan lecturas por completar: {[...new Set([...activeQuotes.filter((q) => phases[q.id] === "reading").map((q) => q.label), ...unread])].join(", ")}. El resultado aparecerá cuando esas fichas estén rellenas, o pásalas a «Entrada manual».</p></div>
      : result && n === 1 ? (() => { const e = result.evaluations[0]!; const q = withProduct[0]!; return <div className="pa-rec" aria-live="polite" data-testid="analisis-unico">
          <p className="pa-kicker">Análisis del presupuesto · {STATUS[e.status]}</p>
          <p className="pa-rec-name">{e.supplier || "Sin proveedor"} <span>· {e.label}</span></p>
          {e.status === "invalid" ? <p className="pa-none">{e.reason}</p> : <>
            <dl className="pa-facts">
              <div><dt>Lotes</dt><dd>{q.mode === "pack" ? `${e.lots} paquetes × ${q.lot} uds a ${euros(q.priceCents)}` : `${e.units} uds a ${euros(q.priceCents)}/ud (múltiplos de ${q.lot})`}</dd></div>
              <div><dt>Recibes</dt><dd>{e.units} uds{e.surplus ? ` (+${e.surplus} sobre ${quantity})` : ", sin sobrante"}</dd></div>
              <div><dt>Mercancía</dt><dd>{euros(e.goodsCents)}</dd></div>
              <div><dt>Portes</dt><dd>{shippingLabel(e.shipping)}</dd></div>
              <div><dt>Total</dt><dd>{e.totalCents === null ? "desconocido (faltan portes)" : euros(e.totalCents)}</dd></div>
              <div><dt>Plazo</dt><dd>Llega el {fmtDate(e.deliveryDate)} · límite antes del {fmtDate(deadline)}</dd></div>
            </dl>
            <p className="pa-why"><strong>Viabilidad:</strong> {e.reason} Sin otra oferta no hay comparación ni ahorro.</p></>}
          <Button disabled={e.status !== "eligible"} onClick={() => { const t = orderDraft(result, withProduct); if (t) downloadText(`borrador-pedido-${quantity}uds.txt`, t); }}>Descargar borrador de pedido</Button>
        </div>; })()
      : result && <>

        <div className="pa-rec" aria-live="polite" data-testid="recomendacion-propia">
          {rec ? <><p className="pa-kicker">Proveedor recomendado</p>
            <p className="pa-rec-name">{rec.winner.supplier} <span>· {rec.winner.label}</span></p>
            <p className="pa-rec-total">{euros(rec.winner.totalCents ?? 0)} <span>{rec.winner.shipping.kind === "included" ? "portes incluidos" : `con ${shippingLabel(rec.winner.shipping)}`}</span></p>
            <dl className="pa-facts"><div><dt>Recibes</dt><dd>{rec.winner.units} uds{rec.winner.surplus ? ` (+${rec.winner.surplus})` : ", sin sobrante"}</dd></div>
              <div><dt>Diferencia</dt><dd>{rec.savingsCents === null ? "Única oferta válida" : `Ahorras ${euros(rec.savingsCents)}`}</dd></div></dl>
            <p className="pa-why"><strong>Por qué:</strong> {rec.reason}</p>
            <Button onClick={() => { const t = orderDraft(result, withProduct); if (t) downloadText(`borrador-pedido-${quantity}uds.txt`, t); }}>Descargar borrador de pedido</Button>
          </> : <><p className="pa-kicker">Sin recomendación</p><p className="pa-none">{result.noOfferReason}</p><Button disabled>Descargar borrador de pedido</Button></>}
        </div>
        <div className="pa-table" role="table" aria-label="Comparación de tus ofertas">{result.evaluations.map((e) => <div role="row" key={e.id} className="pa-tr" data-win={result.winner?.id === e.id}>
          <span role="cell"><strong>{e.supplier || "Sin proveedor"}</strong><br />{e.label} · {STATUS[e.status]}</span>
          <span role="cell">{e.status === "invalid" ? "—" : `${e.units} uds${e.surplus ? ` (+${e.surplus})` : ""}`}</span>
          <span role="cell" className="pa-total">{e.totalCents === null ? (e.status === "invalid" ? "—" : <>{euros(e.goodsCents)}<small> + portes ?</small></>) : euros(e.totalCents)}</span>
          <span role="cell" className="pa-reason">{e.status !== "invalid" && `Llega el ${fmtDate(e.deliveryDate)} · `}{e.reason}</span></div>)}</div>
        {aiEnabled && <ChatBox key="own" quotes={withProduct} quantity={quantity} deadline={deadline} onQuantity={(n) => setQtyText(String(n))} onDeadline={setDeadline} placeholder="¿Por qué esta oferta? · ¿y si necesitara más unidades?" />}
      </>}
    </section>
  </div>;
}
