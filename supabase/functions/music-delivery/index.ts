// supabase/functions/music-delivery/index.ts
// Entrega de la música comprada en lowtide.html. No cobra nada: solo mira si el pedido está pago.
//
//  · {action:"open", order}        → estado del pedido y sus archivos (descarga.html).
//  · {action:"file", order, file}  → link de descarga de un archivo; vence a los 10 minutos.
//  · {action:"send"}               → cron: mail con el link a quienes pagaron (secreto de Vault).
//
// La llave es el número de pedido completo (UUID al azar: no se puede adivinar). Se consulta el pedido
// en cada descarga: si se devolvió la plata, el link deja de andar. Tope: 30 descargas por pedido.
//
// Secretos: RESEND_API_KEY. Opcionales: FANS_FROM_EMAIL, LAB_TO_EMAIL, SITE_URL.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { cors, responder } from "../_shared/public.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPLY_TO = "manupavez22@gmail.com";
const BUCKET = "musica-privada";

const esc = (v: unknown) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const firstName = (full: string) => (full || "").trim().split(/\s+/)[0] || "";

function mail(o: { id: string; buyer_name: string; product_name: string }) {
  const site = Deno.env.get("SITE_URL") || "https://manupavez.com";
  const url = `${site}/descarga.html?orden=${o.id}`;
  return {
    subject: `Tu música: ${o.product_name}`,
    text: `Hola ${firstName(o.buyer_name)}:\n\nGracias por comprar ${o.product_name}. Descargalo acá:\n${url}\n\nEl link es tuyo: guardá los archivos cuando los bajes. Si algo no anda, respondé este mail.\n\nManu`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#10232a;max-width:540px">
      <p>Hola ${esc(firstName(o.buyer_name))}:</p>
      <p>Gracias por comprar <strong>${esc(o.product_name)}</strong>. Ya lo podés descargar.</p>
      <p><a href="${url}" style="display:inline-block;padding:12px 20px;background:#10232a;color:#f1ece0;text-decoration:none;border-radius:4px">Descargar mi música</a></p>
      <p>El link es tuyo: guardá los archivos cuando los bajes. Si algo no anda, respondé este mail.</p>
      <p>Manu</p>
    </div>`,
  };
}

Deno.serve(async (req) => {
  const json = responder(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // ── Mails (solo el cron) ──
  if (body.action === "send") {
    const { data: ok } = await db.rpc("verify_notify_secret", { p_secret: req.headers.get("x-notify-secret") || "" });
    if (ok !== true) return json({ error: "unauthorized" }, 401);
    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) return json({ error: "missing_resend_api_key" }, 500);

    const { data: claimed, error } = await db.rpc("music_claim_deliveries");
    if (error) return json({ error: "claim_failed" }, 500);
    let sent = 0;
    for (const c of claimed || []) {
      let fail: string | null = null;
      const { data: o } = await db.from("orders").select("id, buyer_name, buyer_email, product_name, status").eq("id", c.order_id).maybeSingle();
      if (!o || o.status !== "paid") fail = "el pedido ya no está pago";
      else {
        try {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            // La misma llave en cada reintento: Resend no manda dos veces el mismo mail
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `musica-${o.id}-${c.round}` },
            body: JSON.stringify({ from: Deno.env.get("FANS_FROM_EMAIL") || "Manu Pavez <manu@manupavez.com>", to: [o.buyer_email], reply_to: REPLY_TO, ...mail(o) }),
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) fail = `resend ${res.status}: ${(await res.text()).slice(0, 200)}`;
        } catch (e) {
          fail = String(e).slice(0, 200);
        }
      }
      if (!fail) sent++;
      await db.from("music_deliveries").update({
        status: fail ? "failed" : "sent", last_error: fail, updated_at: new Date().toISOString(),
        ...(fail ? {} : { emailed_at: new Date().toISOString() }),
      }).eq("order_id", c.order_id);
    }
    return json({ ok: true, sent });
  }

  // ── Página de descarga ──
  const orderId = String(body.order || "");
  if (!UUID_RE.test(orderId)) return json({ state: "not_found" });
  const { data: order } = await db.from("orders").select("id, status, product_id, product_name").eq("id", orderId).maybeSingle();
  if (!order) return json({ state: "not_found" });
  const { data: release } = await db.from("music_releases").select("product_id").eq("product_id", order.product_id).maybeSingle();
  if (!release) return json({ state: "not_found" });
  if (order.status !== "paid") {
    return json({ state: order.status === "pending" ? "pending" : order.status === "refunded" ? "refunded" : "closed", name: order.product_name });
  }

  if (body.action === "open") {
    const { data: files, error } = await db.rpc("music_files_for", { p_product: order.product_id });
    if (error) return json({ error: "file_unavailable" }, 502);
    return json({
      state: "paid", name: order.product_name,
      files: (files || []).map((f: { id: string; name: string; size_bytes: number }) => ({ id: f.id, name: f.name, size_bytes: f.size_bytes })),
    });
  }

  if (body.action === "file") {
    const fileId = String(body.file || "");
    if (!UUID_RE.test(fileId)) return json({ error: "file_not_found" }, 404);
    // El archivo tiene que ser del tema comprado (o de un track del EP comprado)
    const { data: files } = await db.rpc("music_files_for", { p_product: order.product_id });
    const file = (files || []).find((f: { id: string }) => f.id === fileId.toLowerCase());
    if (!file) return json({ error: "file_not_found" }, 404);
    const { data: signed, error } = await db.storage.from(BUCKET).createSignedUrl(file.path, 600, { download: file.name });
    if (error || !signed?.signedUrl) return json({ error: "file_unavailable" }, 502);
    const { data: allowed, error: cErr } = await db.rpc("music_count_download", { p_order: order.id });
    if (cErr) return json({ error: "file_unavailable" }, 502);
    if (allowed !== true) return json({ error: "download_limit" }, 429);
    return json({ url: signed.signedUrl });
  }
  return json({ error: "invalid_action" }, 400);
});
