import { createFileRoute } from "@tanstack/react-router";
import { PurchaseAssistant, type AssistantMode } from "@/components/compras/PurchaseAssistant";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { modo?: AssistantMode } =>
    search.modo === "ejemplo" || search.modo === "propio" ? { modo: search.modo } : {},
  component: AssistantPage,
});

function AssistantPage() {
  const { modo } = Route.useSearch();
  return <main style={{ maxWidth: 1150, margin: "auto", padding: "clamp(16px,4vw,48px)" }}>
    <h1 style={{ fontSize: "clamp(2rem,4vw,3.4rem)", fontWeight: 700 }}>Asistente de compras</h1>
    <PurchaseAssistant mode={modo} />
  </main>;
}
