import { supabase, hasSupabase } from "../data/supabaseClient.js";
import { sendLead } from "../data/leadMailer.js";
import { ARTIST, addStructuredData, planSchema } from "../core/structuredData.js";
import { track } from "../core/analytics.js";
import { seats } from "../data/seats.js";

export function initClinicas() {
  const page = document.body.dataset.page;
  const isClinicas = page === "clinicas";
  const isAplicar = page === "aplicar";
  if (!isClinicas && !isAplicar) return;

  initForm();

  if (isClinicas) initInterest();

  // Los planes solo van en /clinicas — /aplicar no los necesita.
  if (isClinicas && hasSupabase()) {
    loadPlans();
  } else if (isClinicas) {
    console.warn("[clinicas] Supabase no configurado — quedan los planes escritos en el HTML");
  }
}

// =========================
// FORM (multi-step)
// =========================
function initForm() {
  const form = document.querySelector("[data-clinic-form]");
  if (!form || form.dataset.bound === "1") return;
  form.dataset.bound = "1";

  const steps = Array.from(form.querySelectorAll(".form-step"));
  const stepNumberEl = document.getElementById("step-number");
  const progressBar = document.querySelector(".form-progress-bar");
  const successPanel = document.querySelector("[data-form-success]");
  const errorEl = form.querySelector("[data-form-error]");

  const total = steps.length;
  let current = 0;

  function setProgress(idx) {
    if (stepNumberEl) stepNumberEl.textContent = String(idx + 1);
    if (progressBar) {
      const pct = Math.round(((idx + 1) / total) * 100);
      progressBar.style.setProperty("--progress", `${pct}%`);
    }
  }

  function showStep(idx) {
    current = Math.max(0, Math.min(total - 1, idx));
    steps.forEach((step, i) => step.classList.toggle("is-active", i === current));
    setProgress(current);

    const firstInput = steps[current].querySelector("input, select, textarea");
    if (firstInput && firstInput.type !== "radio") {
      // Pequeño delay para que se vea la transición del paso
      setTimeout(() => firstInput.focus({ preventScroll: false }), 200);
    }
  }

  function validateStep(step) {
    const required = step.querySelectorAll("[required]");
    for (const input of required) {
      if (input.type === "radio") {
        const group = step.querySelectorAll(`[name="${input.name}"]`);
        const checked = Array.from(group).some((r) => r.checked);
        if (!checked) {
          group[0]?.focus();
          return false;
        }
      } else if (!input.value.trim()) {
        input.focus();
        return false;
      } else if (input.type === "email" && !input.checkValidity()) {
        input.focus();
        return false;
      }
    }
    return true;
  }

  function showError(msg) {
    if (!errorEl) return;
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }

  function hideError() {
    if (!errorEl) return;
    errorEl.hidden = true;
    errorEl.textContent = "";
  }

  // NEXT
  form.querySelectorAll("[data-next]").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideError();
      if (!validateStep(steps[current])) return;
      showStep(current + 1);
    });
  });

  // PREV
  form.querySelectorAll("[data-prev]").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideError();
      showStep(current - 1);
    });
  });

  // ENTER en cualquier input que no sea textarea = avanzar
  form.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (e.target.tagName === "TEXTAREA") return;
    const isLastStep = current === total - 1;
    if (isLastStep) return; // dejá que submit haga lo suyo
    e.preventDefault();
    if (validateStep(steps[current])) showStep(current + 1);
  });

  // SUBMIT
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();

    if (!validateStep(steps[current])) return;

    const submitBtn = form.querySelector('button[type="submit"]');
    const data = Object.fromEntries(new FormData(form));

    submitBtn.disabled = true;
    submitBtn.setAttribute("aria-busy", "true");
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = "Enviando";

    try {
      // Origen del lead: página + campaña (para trackear IG vs directo)
      const params = new URLSearchParams(window.location.search);
      const page = document.body.dataset.page || "unknown";
      const utmSource = params.get("utm_source") || "direct";
      const utmMedium = params.get("utm_medium") || "";
      const utmCampaign = params.get("utm_campaign") || "";
      const origen = [`page:${page}`, `source:${utmSource}`, utmMedium && `medium:${utmMedium}`, utmCampaign && `campaign:${utmCampaign}`, data.plan && `plan:${data.plan}`]
        .filter(Boolean).join(" · ");

      // Guarda la aplicación para el mail de seguimiento (lab-apply). Si falla, no frena el envío.
      saveLabLead({ ...data, source: origen });

      // Envío directo al mail (FormSubmit) — sin API keys ni backend
      await sendLead(
        {
          Nombre: data.name || "",
          Email: data.email || "",
          ...(data.plan ? { Plan: planLabel() } : { Nivel: data.level || "", Objetivo: data.goal || "" }),
          Mensaje: data.message || "",
          Origen: origen,
        },
        { subject: `${data.plan ? `Consulta ${planLabel()}` : "Aplicación Frequency Lab"} — ${data.name || "sin nombre"} [${utmSource}]` }
      );

      // Mostrar éxito
      track(`lab-aplicacion-${page}`);
      form.hidden = true;
      const progressWrap = document.querySelector(".form-progress");
      const introEl = document.querySelector(".form-intro");
      if (progressWrap) progressWrap.hidden = true;
      if (introEl) introEl.hidden = true;
      if (successPanel) {
        successPanel.hidden = false;
        successPanel.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } catch (err) {
      console.error("[lab_leads] submit error:", err);
      showError(
        "No pude enviar automático. Te abro el mail con tus datos como plan B; si no, escribime a manupavez22@gmail.com."
      );
      submitBtn.disabled = false;
      submitBtn.removeAttribute("aria-busy");
      submitBtn.textContent = originalLabel;

      // Plan B: no perder el lead — abrimos el cliente de mail con los datos.
      window.location.href = buildLabMailto(data);
    }
  });

  // "Frecuencia (lista de espera)": lo que la persona vio en el botón elegido
  function planLabel() {
    return form.querySelector('[name="plan"]:checked + label')?.textContent.trim() || "";
  }

  setProgress(0);
}

// lab_leads vía Edge Function (la tabla no acepta inserts públicos). keepalive: llega aunque se navegue.
function saveLabLead(d) {
  const url = window.MP_SUPABASE?.url;
  if (!url) return;
  fetch(`${url}/functions/v1/lab-apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: d.name, email: d.email, level: d.level, goal: d.goal, message: d.message, source: d.source, plan: d.plan }),
    keepalive: true,
  }).catch(() => {});
}

// Fallback: arma un mailto con los datos de la aplicación al Lab.
function buildLabMailto(data = {}) {
  const subject = `Aplicación Frequency Lab — ${data.name || "sin nombre"}`;
  const body = [
    `Nombre: ${data.name || ""}`,
    `Email: ${data.email || ""}`,
    ...(data.plan ? [`Plan: ${data.plan}`] : [`Nivel: ${data.level || ""}`, `Objetivo: ${data.goal || ""}`]),
    "",
    "Mensaje:",
    data.message || "",
  ].join("\n");
  return `mailto:manupavez22@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

// =========================
// PLANES: precio, cupos y lo que incluye salen de la tabla products (panel → Productos).
// El HTML trae los mismos datos escritos, por si la base no responde.
// =========================
const usd = (n) => `USD ${Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
const buyUrl = (slug) => `shop.html?comprar=${encodeURIComponent(slug)}`;

async function loadPlans() {
  try {
    const { data, error } = await supabase.from("products").select("*").eq("category", "mentorias").order("sort");
    if (error) throw error;
    // Sin las columnas de cupos (base todavía sin actualizar) queda lo escrito en el HTML
    const plans = (data || []).filter((p) => p.price_usd && "seats_total" in p);
    plans.forEach(renderPlan);
    const offers = plans.filter((p) => p.active).map((p) => planSchema(p, seats(p).soldOut));
    if (offers.length) {
      addStructuredData("lab", {
        "@type": "Service",
        name: "Frequency Lab",
        serviceType: "Mentoría 1:1 de producción musical",
        description: document.querySelector('meta[name="description"]').content,
        url: "https://manupavez.com/clinicas.html",
        provider: ARTIST,
        offers,
      });
    }
  } catch (err) {
    console.error("[clinicas] Error cargando planes:", err);
  }
}

function renderPlan(p) {
  const card = document.querySelector(`[data-plan="${CSS.escape(p.slug)}"]`);
  const { left, soldOut } = seats(p);
  const places = left === 1 ? "Queda 1 lugar" : `Quedan ${left} lugares`;

  document.querySelectorAll(`[data-plan-price="${CSS.escape(p.slug)}"]`).forEach((el) => { el.textContent = usd(p.price_usd); });
  document.querySelectorAll(`[data-plan-left="${CSS.escape(p.slug)}"]`).forEach((el) => {
    el.textContent = left === null ? "Lugares disponibles" : soldOut ? "Cupos completos" : `${places} de ${p.seats_total}`;
  });
  // Botones de compra fuera de la tarjeta (portada y botón fijo del celular)
  document.querySelectorAll(`[data-plan-buy="${CSS.escape(p.slug)}"]`).forEach((el) => {
    el.textContent = soldOut ? "AVISAME SI SE LIBERA" : "QUIERO MI LUGAR";
    el.href = soldOut ? "#reservar" : buyUrl(p.slug);
    if (soldOut) el.dataset.interest = p.name; else delete el.dataset.interest;
  });
  if (!card) return;

  card.classList.toggle("is-soldout", soldOut);
  card.querySelector("[data-plan-name]").textContent = p.name;
  card.querySelector("[data-plan-status]").textContent = soldOut ? "CUPOS COMPLETOS" : left === null ? "Disponible" : places;

  const features = (Array.isArray(p.features) ? p.features : []).filter((f) => f?.text);
  if (features.length) {
    card.querySelector("[data-plan-features]").innerHTML = features
      .sort((x, y) => Number(Boolean(y.highlight)) - Number(Boolean(x.highlight)))
      .map((f) => `<li${f.highlight ? ' class="is-top"' : ""}>${escapeHtml(f.text)}</li>`).join("");
  }

  const seatsEl = card.querySelector("[data-plan-seats]");
  seatsEl.hidden = left === null;
  if (left !== null) {
    seatsEl.innerHTML = `
      <span class="lx-seats__dots" aria-hidden="true">${p.seats_total <= 12 ? Array.from({ length: p.seats_total }, (_, i) => `<i${i < p.seats_taken ? ' class="is-taken"' : ""}></i>`).join("") : ""}</span>
      <span class="lx-seats__label">${Math.min(p.seats_taken, p.seats_total)}/${p.seats_total} alumnos</span>`;
  }

  card.querySelector("[data-plan-actions]").innerHTML = soldOut
    ? `<a class="mp-btn ghost" href="#reservar" data-interest="${escapeHtml(p.name)}">AVISAME SI SE LIBERA</a>`
    : `<a class="mp-btn primary" href="${escapeHtml(buyUrl(p.slug))}">QUIERO MI LUGAR</a>
       <a class="lx-link" href="#reservar" data-interest="${escapeHtml(p.name)}">Tengo una duda antes</a>`;

  const wait = document.querySelector(`[name="plan"][value="${CSS.escape(p.name)}"] + label`);
  if (wait) wait.textContent = `${p.name}${soldOut ? " (lista de espera)" : ""}`;
}

// "Avisame" y "Tengo una duda" llegan al formulario con el plan ya elegido.
// También desde el shop: clinicas.html?plan=Frecuencia#reservar
function initInterest() {
  const pick = (name) => {
    const radio = [...document.querySelectorAll('[data-clinic-form] [name="plan"]')].find((r) => r.value === name);
    if (radio) radio.checked = true;
  };
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-interest]");
    if (a) pick(a.dataset.interest);
  });
  pick(new URLSearchParams(location.search).get("plan"));
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}
