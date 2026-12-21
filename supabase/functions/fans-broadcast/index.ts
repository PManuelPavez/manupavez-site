// supabase/functions/fans-broadcast/index.ts
// Mails a la lista de fans desde el panel (admin.html#fans). Solo admin (JWT + profiles.is_admin).
//
//  · {action:"test", kind, lang, subject, body, cta_label, cta_url} → un ejemplo solo a Manu (LAB_TO_EMAIL).
//  · {action:"send", id, expected, ...mismo contenido}        → a los fans activos de ese idioma que aceptaron ese tema.
//    `expected` es la cantidad que Manu confirmó: si cambió, no sale nada.
//  · {action:"retry", id} → solo a quienes les falló.
//
// Nadie recibe dos veces el mismo mail: fan_campaign_claim reserva antes de mandar. Si Resend no
// contesta (no se sabe si salió) queda en "sending" y NO se reintenta.
//
// Secretos: RESEND_API_KEY. Opcionales: FANS_FROM_EMAIL, LAB_TO_EMAIL.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { clean, cleanText, cors, responder } from "../_shared/public.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPLY_TO = "manupavez22@gmail.com";
const BATCH = 100;       // máximo de Resend por llamada
const MAX_BATCHES = 20;
const TXT = {
  es: {
    fecha: "Te escribo porque pediste que te avise de próximas fechas.",
    musica: "Te escribo porque pediste que te avise de fechas y música nueva.",
    unsub: "Darme de baja",
  },
  en: {
    fecha: "You're getting this because you asked to hear about new dates.",
    musica: "You're getting this because you asked to hear about new dates and music.",
    unsub: "Unsubscribe",
  },
};

type Mail = { kind: "fecha" | "musica"; lang: "es" | "en"; subject: string; body: string; cta_label: string | null; cta_url: string | null };

const esc = (v: unknown) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const unsubUrl = (token: string, lang: string) => `https://manupavez.com/baja.html?t=${token}${lang === "en" ? "&l=en" : ""}`;

function readMail(b: Record<string, unknown>): Mail | string {
  const kind = b.kind === "musica" ? "musica" : b.kind === "fecha" ? "fecha" : null;
  const lang = b.lang === "en" ? "en" : b.lang === "es" ? "es" : null;
  const subject = clean(b.subject, 150);
  const body = cleanText(b.body, 5000);
  const label = clean(b.cta_label, 40);
  const url = clean(b.cta_url, 500);
  if (!kind) return "invalid_kind";
  if (!lang) return "invalid_lang";
  if (!subject) return "missing_subject";
  if (!body) return "missing_body";
  if (Boolean(label) !== Boolean(url)) return "incomplete_button";
  if (url) {
    try { if (new URL(url).protocol !== "https:") return "invalid_url"; } catch { return "invalid_url"; }
  }
  return { kind, lang, subject, body, cta_label: label || null, cta_url: url || null };
}

function mailHtml(m: Mail, unsub: string) {
  const paras = m.body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px">${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("");
  const cta = m.cta_url
    ? `<p style="margin:26px 0 8px"><a href="${esc(m.cta_url)}" style="display:inline-block;padding:13px 22px;border-radius:4px;background:#e6f36b;color:#10232a;font-weight:700;text-decoration:none">${esc(m.cta_label)}</a></p>` : "";
  return `<div style="background:#10232a;padding:28px 16px;font-family:system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#f1ece0">
  <div style="max-width:540px;margin:0 auto;font-size:16px;line-height:1.6">
    <h1 style="margin:0 0 20px;font-size:26px;line-height:1.15;color:#ffffff">${esc(m.subject)}</h1>
    ${paras}${cta}
    <p style="margin:24px 0 0">Manu</p>
    <p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #2c464f;font-size:12px;color:#a9b8b8">${TXT[m.lang][m.kind]}
      <a href="${esc(unsub)}" style="color:#a9b8b8">${TXT[m.lang].unsub}</a></p>
  </div>
</div>`;
}

function mailText(m: Mail, unsub: string) {
  return [m.body, m.cta_url ? `${m.cta_label}: ${m.cta_url}` : "", "Manu", `${TXT[m.lang][m.kind]}\n${TXT[m.lang].unsub}: ${unsub}`].filter(Boolean).join("\n\n");
}

const from = () => Deno.env.get("FANS_FROM_EMAIL") || "Manu Pavez <manu@manupavez.com>";
const message = (m: Mail, to: string, token: string) => ({
  from: from(), to: [to], reply_to: REPLY_TO, subject: m.subject,
  html: mailHtml(m, unsubUrl(token, m.lang)), text: mailText(m, unsubUrl(token, m.lang)),
  headers: { "List-Unsubscribe": `<${unsubUrl(token, m.lang)}>` },
});

// ok: aceptado · rejected: seguro que no salió (se puede reintentar) · unknown: no se sabe
async function resend(path: string, payload: unknown): Promise<{ result: "ok" | "rejected" | "unknown"; error: string | null }> {
  try {
    const res = await fetch(`https://api.resend.com/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) return { result: "ok", error: null };
    const error = `resend_${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
    return { result: res.status < 500 ? "rejected" : "unknown", error };
  } catch (e) {
    return { result: "unknown", error: `resend_error: ${String(e).slice(0, 200)}` };
  }
}

Deno.serve(async (req) => {
  const json = responder(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (jwt.split(".").length !== 3) return json({ error: "unauthorized" }, 401);
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return json({ error: "unauthorized" }, 401);
  const { data: prof } = await db.from("profiles").select("is_admin").eq("user_id", u.user.id).maybeSingle();
  if (prof?.is_admin !== true) return json({ error: "unauthorized" }, 401);
  if (!Deno.env.get("RESEND_API_KEY")) return json({ error: "resend_not_configured" }, 500);

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }

  if (b.action === "test") {
    const m = readMail(b);
    if (typeof m === "string") return json({ error: m }, 400);
    const to = (Deno.env.get("LAB_TO_EMAIL") || REPLY_TO).split(",")[0].trim();
    const r = await resend("emails", { ...message(m, to, "ejemplo"), subject: `[PRUEBA] ${m.subject}` });
    return r.result === "ok" ? json({ ok: true }) : json({ error: r.error }, 502);
  }

  const id = String(b.id || "");
  if (!UUID_RE.test(id)) return json({ error: "invalid_id" }, 400);
  let mail: Mail;

  if (b.action === "send") {
    const m = readMail(b);
    if (typeof m === "string") return json({ error: m }, 400);
    let q = db.from("fans").select("id", { count: "exact", head: true }).is("unsubscribed_at", null).eq("lang", m.lang);
    if (m.kind === "musica") q = q.eq("wants_music", true);
    const { count, error: cErr } = await q;
    if (cErr) return json({ error: "db_error" }, 500);
    if (!count) return json({ error: "no_recipients" }, 400);
    if (count !== Number(b.expected)) return json({ error: "count_changed", count }, 409);
    const { error } = await db.from("fan_campaigns").insert({ id, ...m });
    if (error) return json({ error: error.code === "23505" ? "already_sent" : "db_error" }, error.code === "23505" ? 409 : 500);
    mail = m;
  } else if (b.action === "retry") {
    const { data } = await db.from("fan_campaigns").select("kind, lang, subject, body, cta_label, cta_url").eq("id", id).maybeSingle();
    if (!data) return json({ error: "not_found" }, 404);
    mail = data as Mail;
  } else return json({ error: "invalid_action" }, 400);

  let sent = 0, failed = 0, unknown = 0;
  let lastError: string | null = null;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data: people, error } = await db.rpc("fan_campaign_claim", { p_campaign: id, p_limit: BATCH });
    if (error) { lastError = "db_error"; break; }
    if (!people?.length) break;
    // deno-lint-ignore no-explicit-any
    const r = await resend("emails/batch", people.map((p: any) => message(mail, p.email, p.unsub_token)));
    // deno-lint-ignore no-explicit-any
    const ids = people.map((p: any) => p.fan_id);
    const status = r.result === "ok" ? "sent" : r.result === "rejected" ? "failed" : "sending";
    const { error: uErr } = await db.from("fan_sends")
      .update({ status, error: r.error, updated_at: new Date().toISOString() }).eq("campaign_id", id).in("fan_id", ids);
    if (uErr) console.error("[fans-broadcast] update", uErr.message);
    if (r.result === "ok") { sent += ids.length; continue; }
    lastError = r.error;
    if (r.result === "rejected") failed += ids.length; else unknown += ids.length;
    break; // con un error no se sigue: los que faltan salen con "Reintentar"
  }
  return json({ ok: !lastError, sent, failed, unknown, error: lastError });
});
