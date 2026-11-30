import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { assistantChat, type Extracted } from "@/lib/compras/assistant.functions";
import { euros } from "@/lib/compras/compare";
import type { Quote } from "@/lib/compras/quotes";

export const fmtDate = (d: string) => { const t = Date.parse(`${d}T12:00:00Z`); return Number.isNaN(t) ? (d || "sin fecha") : new Date(t).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }); };
export const toBase64 = async (f: Blob) => { const b = new Uint8Array(await f.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const centsText = (c: number) => (Number.isFinite(c) ? (c / 100).toFixed(2).replace(".", ",") : "");
export function downloadText(name: string, txt: string) {
  const url = URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

type Msg = { role: "user" | "assistant"; text: string; facts?: string };
/** Chat con Gemini: envía solo el estado validado de ESTA comparación y solo al pulsar Enviar. */
export function ChatBox({ quotes, quantity, deadline, onQuantity, onDeadline, placeholder }: {
  quotes: Quote[]; quantity: number; deadline: string; onQuantity: (n: number) => void; onDeadline: (d: string) => void; placeholder: string;
}) {
  const chat = useServerFn(assistantChat);
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function ask(e: React.FormEvent) {
    e.preventDefault(); const text = message.trim(); if (!text) return;
    setBusy(true); setError(null);
    const r = await chat({ data: { message: text, history: history.slice(-10).map((h) => ({ role: h.role, text: h.text })), quantity, deadline, quotes } })
      .catch(() => ({ ok: false as const, error: "Error de conexión." }));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    if (r.data.quantity !== null) onQuantity(r.data.quantity);
    if (r.data.deadline) onDeadline(r.data.deadline);
    setHistory((h) => [...h, { role: "user" as const, text }, { role: "assistant" as const, text: r.data.answer, ...(r.data.facts ? { facts: r.data.facts } : {}) }].slice(-12));
    setMessage("");
  }
  return <form className="pa-chat" onSubmit={ask} aria-label="Preguntar al asistente">
    <ol aria-live="polite">{history.map((h, i) => <li key={i}><p className={h.role === "user" ? "pa-you" : "pa-ai"}>{h.text}</p>{h.facts && <pre className="pa-refs">{h.facts}</pre>}</li>)}</ol>
    <label className="pa-field">Pregunta o cambia el encargo<input value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} placeholder={placeholder} /></label>
    <Button type="submit" disabled={busy || !message.trim()}>{busy ? "Pensando…" : "Enviar"}</Button>
    {error && <p className="pa-notice" role="alert">{error}</p>}
  </form>;
}

export type ReadState = { status: "reading" } | { status: "ok"; data: Extracted; fingerprint: string } | { status: "error"; error: string };
export const readLine = (d: Extracted) => `${d.supplier} · ${d.mode === "pack" ? `${euros(d.priceCents)} por paquete de ${d.lot}` : `${euros(d.priceCents)}/ud en múltiplos de ${d.lot}`} · ${d.shippingKind === "included" ? "portes incluidos" : d.shippingKind === "amount" && d.shippingCents !== null ? `portes ${euros(d.shippingCents)}` : "portes desconocidos"} · entrega ${fmtDate(d.deliveryDate)}`;
/** Revisión conjunta de todas las lecturas antes de aplicarlas; los errores se reintentan uno a uno. */
export function ReadReview({ items, busy, onApply, onDiscard, onRetry }: {
  items: { id: string; label: string; read: ReadState; kept: string[] }[]; busy: boolean; onApply: () => void; onDiscard: (id: string) => void; onRetry: (id: string) => void;
}) {
  const oks = items.filter((i) => i.read.status === "ok");
  return <div className="pa-extract" role="region" aria-label="Revisar lecturas de Gemini" data-testid="revision-lecturas"><h3>Revisa lo leído antes de aplicar</h3>
    {items.map((i) => <div key={i.id} className="pa-review-item">
      <p><strong>{i.label}</strong></p>
      {i.read.status === "ok" ? <>
        <p>{readLine(i.read.data)}</p>
        <p className="pa-refs">Artículo leído: «{i.read.data.product}» · Citas: {i.read.data.references.map((r) => `«${r}»`).join(" ")}</p>
        {(i.read.data.notes ?? []).map((n) => <p key={n} className="pa-sub">{i.read.status === "ok" && i.read.data.referencesVerified ? "✓ " : "ℹ "}{n}</p>)}
        {i.kept.length > 0 && <p className="pa-warn">Se conservan tus datos corregidos a mano: {i.kept.join(", ")}.</p>}
        {i.read.data.warnings.map((w) => <p key={w} className="pa-warn">⚠ {w}</p>)}
        <Button size="sm" variant="outline" onClick={() => onDiscard(i.id)}>Descartar esta lectura</Button>
      </> : i.read.status === "error" ? <><p className="pa-err" role="alert">No se pudo leer: {i.read.error}</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onRetry(i.id)}>Reintentar solo {i.label}</Button></> : <p>Leyendo…</p>}
    </div>)}
    {oks.length > 0 && <Button onClick={onApply} disabled={busy}>Aplicar {oks.length === 1 ? "la lectura" : `las ${oks.length} lecturas`} y calcular</Button>}
    {oks.length > 0 && <p className="pa-sub">Ya leídas: aplicar y calcular se hace en tu navegador, sin volver a enviar nada a Gemini.</p>}
  </div>;
}

/** Aviso de contradicción sobre el tipo de precio con corrección en un clic; cualquier edición del precio también lo resuelve. */
export function PricingDoubtNote({ q, onResolve }: { q: Quote; onResolve: (mode: Quote["mode"]) => void }) {
  if (!q.pricingDoubt) return null;
  const price = euros(q.priceCents);
  return <div className="pa-warn pa-doubt" role="alert">
    <p>⚠ {q.pricingDoubt} No se recomendará esta oferta hasta que lo aclares.</p>
    <div className="pa-doubt-actions">
      <Button type="button" variant="outline" size="sm" onClick={() => onResolve("unit")}>{price} por unidad, múltiplos de {q.lot}</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => onResolve("pack")}>{price} por paquete de {q.lot}</Button>
    </div>
  </div>;
}
