import { z } from "zod";

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const quoteSchema = z.object({
  id: z.string().min(1).max(40), label: z.string().min(1).max(60), supplier: z.string().max(120), product: z.string().max(160), mode: z.enum(["pack", "unit"]),
  priceCents: z.union([z.number().int().min(0).max(10_000_000), z.nan()]), lot: z.union([z.number().int().min(1).max(10_000), z.nan()]),
  shipping: z.discriminatedUnion("kind", [z.object({ kind: z.literal("included") }), z.object({ kind: z.literal("amount"), cents: z.union([z.number().int().min(0).max(1_000_000), z.nan()]) }), z.object({ kind: z.literal("unknown") })]),
  deliveryDate: z.string().max(10), pending: z.boolean(), source: z.enum(["documento de ejemplo", "lectura IA", "entrada manual", "correo pegado", "PDF local"]), sameItem: z.boolean(), docLabel: z.string().max(120), docText: z.string().max(6000),
  edited: z.array(z.enum(["supplier", "mode", "priceCents", "lot", "shipping", "deliveryDate", "pending"])).max(7),
});
export const chatInput = z.object({
  message: z.string().min(1).max(500),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(1500) })).max(12),
  quantity: z.number().int().min(1).max(10_000),
  deadline: z.string().regex(dateRe),
  quotes: z.array(quoteSchema).min(2).max(6),
});
