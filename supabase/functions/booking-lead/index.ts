// supabase/functions/booking-lead/index.ts
// Guarda cada pedido de fecha (home y /booking, es y en) en booking_leads → panel, "Pedidos de fecha".
// El aviso a Manu sigue saliendo por FormSubmit desde la web.
//
// Público: campo trampa (website) + límite de 5 pedidos por mail en 24 h y 200 por día en total.
// Reenviar el mismo mensaje no lo duplica.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { clean, cleanText, EMAIL_RE, cors, responder } from "../_shared/public.ts";

const TYPES = ["club", "festival", "fiesta-privada", "open-air", "after", "clinica", "otro"];

// "2027-02-30" tiene la forma correcta pero no existe: Postgres rechazaría todo el pedido
function realDate(v: unknown) {
  const s = clean(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

Deno.serve(async (req) => {
  const json = responder(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (clean(body?.website)) return json({ ok: true }); // bot: se ignora en silencio

  const email = clean(body?.email, 200).toLowerCase();
  const name = clean(body?.name, 120);
  const message = cleanText(body?.message, 4000);
  if (!EMAIL_RE.test(email)) return json({ error: "invalid_email" }, 400);
  if (!name) return json({ error: "invalid_name" }, 400);
  if (!message) return json({ error: "invalid_message" }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const [{ data: mine }, { count: all }] = await Promise.all([
    db.from("booking_leads").select("message").eq("email", email).gt("created_at", dayAgo).limit(5),
    db.from("booking_leads").select("id", { count: "exact", head: true }).gt("created_at", dayAgo),
  ]);
  if (mine?.some((l) => l.message === message)) return json({ ok: true, repeated: true });
  if ((mine?.length ?? 0) >= 5 || (all ?? 0) >= 200) return json({ ok: true, throttled: true });

  const type = clean(body.type, 40);
  const { error } = await db.from("booking_leads").insert({
    name,
    email,
    event_type: TYPES.includes(type) ? type : null,
    message,
    event_date: realDate(body.event_date),
    lang: body.lang === "en" ? "en" : "es",
  });
  if (error) {
    console.error("[booking-lead] insert", error.message);
    return json({ error: "save_failed" }, 500);
  }
  return json({ ok: true });
});
