// supabase/functions/fans-subscribe/index.ts
// Alta en la lista de fans desde la web (inicio) y Frequency Beat: fechas y música nueva.
// Doble alta: guarda el pedido y manda un mail con un link; recién al confirmar (confirmar.html → fan_confirm)
// la persona queda en la lista. Los topes viven en la base (fan_request).
// La respuesta es siempre la misma: no revela si un mail ya estaba anotado.
// Las altas desde entradas / lista de espera las hace tickets-checkout (casilla marcada).
//
// Secretos: RESEND_API_KEY. Opcional: FANS_FROM_EMAIL.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { clean, EMAIL_RE, cors, responder } from "../_shared/public.ts";

const REPLY_TO = "manupavez22@gmail.com";
// De dónde llegó la visita: viaja en el link para que el alta se cuente con su origen real
const ORIGINS = ["instagram", "google", "facebook", "whatsapp", "youtube", "spotify", "soundcloud", "tiktok"];
const TXT = {
  es: {
    subject: "Confirmá tu mail",
    title: "Falta un paso",
    body: "Pediste que te avise de fechas y música nueva. Tocá el botón para confirmar que este mail es tuyo.",
    cta: "Confirmar mi mail",
    foot: "Si no fuiste vos, no hagas nada: no vas a recibir más mails. El link vale 7 días.",
  },
  en: {
    subject: "Confirm your email",
    title: "One more step",
    body: "You asked to hear about new dates and music. Tap the button to confirm this email is yours.",
    cta: "Confirm my email",
    foot: "If this wasn't you, just ignore it: you won't get any more emails. The link works for 7 days.",
  },
};

function message(to: string, lang: "es" | "en", url: string) {
  const t = TXT[lang];
  const href = url.replace(/&/g, "&amp;");
  return {
    from: Deno.env.get("FANS_FROM_EMAIL") || "Manu Pavez <manu@manupavez.com>",
    to: [to],
    reply_to: REPLY_TO,
    subject: t.subject,
    html: `<div style="background:#0a0a0a;padding:28px 16px;font-family:system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#f1ece0">
  <div style="max-width:540px;margin:0 auto;font-size:16px;line-height:1.6">
    <h1 style="margin:0 0 20px;font-size:26px;line-height:1.15;color:#ffffff">${t.title}</h1>
    <p style="margin:0 0 16px">${t.body}</p>
    <p style="margin:26px 0 8px"><a href="${href}" style="display:inline-block;padding:13px 22px;border-radius:4px;background:#e6f36b;color:#0a0a0a;font-weight:700;text-decoration:none">${t.cta}</a></p>
    <p style="margin:24px 0 0">Manu</p>
    <p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #2e2e2e;font-size:12px;color:#a9b8b8">${t.foot}</p>
  </div>
</div>`,
    text: [t.title, t.body, `${t.cta}: ${url}`, "Manu", t.foot].join("\n\n"),
  };
}

Deno.serve(async (req) => {
  const json = responder(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (clean(body?.website)) return json({ ok: true }); // bot: se ignora en silencio

  const email = clean(body?.email, 200).toLowerCase();
  if (!EMAIL_RE.test(email)) return json({ error: "invalid_email" }, 400);
  const lang = body.lang === "en" ? "en" : "es";

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: token, error } = await db.rpc("fan_request", {
    p_email: email,
    p_city: clean(body.city, 80),
    p_source: body.source === "beat" ? "beat" : "web",
    p_wants_music: body.music === true, // solo si el formulario decía "música nueva"
    p_lang: lang,
  });
  if (error) {
    console.error("[fans-subscribe]", error.message);
    return json({ error: "save_failed" }, 500);
  }
  if (!token) return json({ ok: true }); // ya es fan o llegó a un tope

  const q = new URLSearchParams({ t: String(token) });
  if (lang === "en") q.set("l", "en");
  const origin = clean(body.origin, 20);
  if (ORIGINS.includes(origin)) q.set("utm_source", origin);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify(message(email, lang, `https://manupavez.com/confirmar.html?${q}`)),
    });
    if (!res.ok) throw new Error(`resend_${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  } catch (e) {
    console.error("[fans-subscribe]", String(e));
    // El mail no salió: se libera el pedido para que pueda probar de nuevo enseguida
    await db.from("fan_pending").delete().eq("token", token);
    return json({ error: "mail_failed" }, 502);
  }
  return json({ ok: true });
});
