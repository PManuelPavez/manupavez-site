// supabase/functions/waitlist-mail/index.ts
// Mails a la lista de espera de un plan del Lab, desde el panel (admin.html#lista-espera). Solo admin.
//
//  · {action:"test", plan, kind, subject, body, cta_label, cta_url} → un ejemplo solo a Manu (LAB_TO_EMAIL).
//  · {action:"send", id, expected, ...mismo contenido} → a quienes siguen esperando ese plan.
//    `expected` es la cantidad que Manu confirmó: si cambió, no sale nada.
//    kind "lugar" (se liberó un lugar) no sale si el plan sigue completo en Productos.
//  · {action:"retry", id} → solo a quienes les falló.
//
// Nadie recibe dos veces el mismo mail: lab_waitlist_claim reserva antes de mandar. Si Resend no
// contesta (no se sabe si salió) queda en "sending" y NO se reintenta.
//
// Secretos: RESEND_API_KEY. Opcionales: FANS_FROM_EMAIL, LAB_TO_EMAIL.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { clean, cleanText, cors, responder } from "../_shared/public.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPLY_TO = "manupavez22@gmail.com";
const BATCH = 100; // máximo de Resend por llamada
const MAX_BATCHES = 10;

type Mail = { plan_slug: string; kind: "lugar" | "otro"; subject: string; body: string; cta_label: string | null; cta_url: string | null };

const esc = (v: unknown) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function readMail(b: Record<string, unknown>): Mail | string {
  const plan_slug = clean(b.plan, 80);
  const kind = b.kind === "lugar" || b.kind === "otro" ? b.kind : null;
  const subject = clean(b.subject, 150);
  const body = cleanText(b.body, 5000);
  const label = clean(b.cta_label, 40);
  const url = clean(b.cta_url, 500);
  if (!plan_slug) return "invalid_plan";
  if (!kind) return "invalid_kind";
  if (!subject) return "missing_subject";
  if (!body) return "missing_body";
  if (Boolean(label) !== Boolean(url)) return "incomplete_button";
  if (url) {
    try { if (new URL(url).protocol !== "https:") return "invalid_url"; } catch { return "invalid_url"; }
  }
  return { plan_slug, kind, subject, body, cta_label: label || null, cta_url: url || null };
}

const foot = (plan: string) => `Te escribo porque te anotaste en la lista de espera de ${plan}. Si ya no querés esperar, respondé este mail y te saco.`;

function message(m: Mail, plan: string, to: string) {
  const paras = m.body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px">${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("");
  const cta = m.cta_url
    ? `<p style="margin:26px 0 8px"><a href="${esc(m.cta_url)}" style="display:inline-block;padding:13px 22px;border-radius:4px;background:#e6f36b;color:#0a0a0a;font-weight:700;text-decoration:none">${esc(m.cta_label)}</a></p>` : "";
  return {
    from: Deno.env.get("FANS_FROM_EMAIL") || "Manu Pavez <manu@manupavez.com>",
    to: [to], reply_to: REPLY_TO, subject: m.subject,
    html: `<div style="background:#0a0a0a;padding:28px 16px;font-family:system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#f1ece0">
  <div style="max-width:540px;margin:0 auto;font-size:16px;line-height:1.6">
    <h1 style="margin:0 0 20px;font-size:26px;line-height:1.15;color:#ffffff">${esc(m.subject)}</h1>
    ${paras}${cta}
    <p style="margin:24px 0 0">Manu</p>
    <p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #2e2e2e;font-size:12px;color:#a9b8b8">${esc(foot(plan))}</p>
  </div>
</div>`,
    text: [m.body, m.cta_url ? `${m.cta_label}: ${m.cta_url}` : "", "Manu", foot(plan)].filter(Boolean).join("\n\n"),
    headers: { "List-Unsubscribe": `<mailto:${REPLY_TO}?subject=${encodeURIComponent("Salir de la lista de espera")}>` },
  };
}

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

  const id = String(b?.id || "");
  let mail: Mail;
  if (b?.action === "test" || b?.action === "send") {
    const m = readMail(b);
    if (typeof m === "string") return json({ error: m }, 400);
    mail = m;
  } else if (b?.action === "retry") {
    if (!UUID_RE.test(id)) return json({ error: "invalid_id" }, 400);
    const { data } = await db.from("lab_waitlist_mails").select("plan_slug, kind, subject, body, cta_label, cta_url").eq("id", id).maybeSingle();
    if (!data) return json({ error: "not_found" }, 404);
    mail = data as Mail;
  } else return json({ error: "invalid_action" }, 400);

  const { data: plan } = await db.from("products").select("name, seats_total, seats_taken").eq("slug", mail.plan_slug).maybeSingle();
  if (!plan) return json({ error: "invalid_plan" }, 400);

  if (b.action === "test") {
    const to = (Deno.env.get("LAB_TO_EMAIL") || REPLY_TO).split(",")[0].trim();
    const r = await resend("emails", { ...message(mail, plan.name, to), subject: `[PRUEBA] ${mail.subject}` });
    return r.result === "ok" ? json({ ok: true }) : json({ error: r.error }, 502);
  }

  // No avisar de un lugar que en la web sigue figurando completo (tampoco al reintentar)
  if (mail.kind === "lugar" && plan.seats_total && (plan.seats_taken ?? 0) >= plan.seats_total) return json({ error: "no_seats" }, 409);

  if (b.action === "send") {
    if (!UUID_RE.test(id)) return json({ error: "invalid_id" }, 400);
    const { count, error: cErr } = await db.from("lab_waitlist").select("id", { count: "exact", head: true })
      .eq("plan_slug", mail.plan_slug).eq("status", "espera");
    if (cErr) return json({ error: "db_error" }, 500);
    if (!count) return json({ error: "no_recipients" }, 400);
    if (count !== Number(b.expected)) return json({ error: "count_changed", count }, 409);
    const { error } = await db.from("lab_waitlist_mails").insert({ id, ...mail });
    if (error) return json({ error: error.code === "23505" ? "already_sent" : "db_error" }, error.code === "23505" ? 409 : 500);
  }

  let sent = 0, failed = 0, unknown = 0;
  let lastError: string | null = null;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data: people, error } = await db.rpc("lab_waitlist_claim", { p_mail: id, p_limit: BATCH });
    if (error) { lastError = "db_error"; break; }
    if (!people?.length) break;
    // deno-lint-ignore no-explicit-any
    const r = await resend("emails/batch", people.map((p: any) => message(mail, plan.name, p.email)));
    // deno-lint-ignore no-explicit-any
    const ids = people.map((p: any) => p.person_id);
    const status = r.result === "ok" ? "sent" : r.result === "rejected" ? "failed" : "sending";
    const { error: uErr } = await db.from("lab_waitlist_sends")
      .update({ status, error: r.error, updated_at: new Date().toISOString() }).eq("mail_id", id).in("person_id", ids);
    if (uErr) console.error("[waitlist-mail] update", uErr.message);
    if (r.result === "ok") { sent += ids.length; continue; }
    lastError = r.error;
    if (r.result === "rejected") failed += ids.length; else unknown += ids.length;
    break; // con un error no se sigue: los que faltan salen con "Reintentar"
  }
  return json({ ok: !lastError, sent, failed, unknown, error: lastError });
});
