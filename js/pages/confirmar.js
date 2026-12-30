// confirmar.js — confirmar.html?t=<token>: último paso del alta en la lista de fans.
// Pide un clic a propósito: algunos correos abren los links solos para revisarlos, y eso no es confirmar.
import { initAnalytics, track } from "../core/analytics.js";

const params = new URLSearchParams(location.search);
const en = params.get("l") === "en";
const T = en ? {
  ask: ["CONFIRM YOUR EMAIL", "Tap the button and I'll write when there's a new date or a new track."],
  button: "CONFIRM",
  wait: "CONFIRMING…",
  link: ["INCOMPLETE LINK", "Open the link exactly as it came in the email."],
  ok: ["YOU'RE IN", "I'll write when there's a new date or a new track. You can unsubscribe anytime."],
  already: ["YOU WERE ALREADY IN", "Your email was already confirmed. Nothing else to do."],
  expired: ["THIS LINK EXPIRED", "Sign up again on the website and I'll send you a new one."],
  fail: ["SOMETHING WENT WRONG", "Looks like there's no connection. Try again in a moment."],
} : {
  ask: ["CONFIRMÁ TU MAIL", "Tocá el botón y te escribo cuando haya una fecha o salga un tema."],
  button: "CONFIRMAR",
  wait: "CONFIRMANDO…",
  link: ["LINK INCOMPLETO", "Abrí el link tal cual te llegó en el mail."],
  ok: ["YA ESTÁS EN LA LISTA", "Te escribo cuando haya una fecha o salga un tema. Podés darte de baja cuando quieras."],
  already: ["YA ESTABAS EN LA LISTA", "Tu mail ya estaba confirmado. No hace falta nada más."],
  expired: ["ESTE LINK VENCIÓ", "Anotate de nuevo en la web y te mando otro."],
  fail: ["NO SE PUDO", "Parece que no hay conexión. Probá de nuevo en un momento."],
};

const $ = (s) => document.querySelector(s);
const btn = $("[data-confirm]");
const home = $("[data-home]");
const show = ([title, text]) => { $("[data-title]").textContent = title; $("[data-text]").textContent = text; };
const finish = (msg) => { show(msg); btn.hidden = true; home.hidden = false; };

if (en) {
  document.documentElement.lang = "en";
  document.title = "Confirm your email | Manu Pavez";
  home.textContent = "GO TO MANUPAVEZ.COM";
  home.href = "en/index.html";
}
initAnalytics();

const token = params.get("t") || "";
const cfg = window.MP_SUPABASE || {};
if (!/^[0-9a-f-]{36}$/i.test(token) || !cfg.url) finish(T.link);
else {
  show(T.ask);
  btn.textContent = T.button;
  btn.hidden = false;
}

btn.addEventListener("click", async () => {
  btn.disabled = true;
  btn.textContent = T.wait;
  try {
    const res = await fetch(`${cfg.url}/rest/v1/rpc/fan_confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` },
      body: JSON.stringify({ p_token: token }),
    });
    if (!res.ok) throw new Error(String(res.status));
    const result = await res.json();
    if (result === "ok") track("fans-alta");
    finish(T[result] || T.expired);
  } catch {
    show(T.fail);
    btn.disabled = false;
    btn.textContent = T.button;
  }
});
