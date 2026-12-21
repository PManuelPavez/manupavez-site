import { initNav } from "./features/nav.js";
import { initReveal } from "./features/reveal.js";
import { initScrollytelling } from "./features/scrollytelling.js";
import { initEventos } from "./features/eventos.js";
import { initActiveNav } from "./features/activeNav.js";
import { initScrollTop } from "./features/scrollTop.js";
import { initSliders } from "./features/slider.js";
import { initIgSlider } from "./features/igSlider.js";
import { initContactForm } from "./features/forms.js";
import { initStudentAuth } from "./features/auth.js";
import { initEntryGate } from "./features/entryGate.js";
import { initCounters } from "./features/counters.js";
import { initDetailsFocus } from "./features/detailsFocus.js";
import { initViewportPause } from "./features/viewportPause.js";
import { initCrtWarp } from "./features/crtWarp.js";
import { initHeroVideo, initBookingPanel } from "./features/bookingFlyer.js";
import { initFanSignup } from "./features/fanSignup.js";
import { initHashJump } from "./features/hashJump.js";
import { initAnalytics } from "./core/analytics.js";
import { initApplyBar } from "./features/applyBar.js";
import { initHome } from "./pages/home.js";
import { initPresskit } from "./pages/presskit.js";
import { initClinicas } from "./pages/clinicas.js";
import { initBio } from "./pages/bio.js";

function safeInit(name, fn) {
  try {
    fn();
  } catch (e) {
    console.error(`[init:${name}]`, e);
  }
}

// Site-wide features (no dependen de Supabase)
safeInit("analytics", initAnalytics);
safeInit("nav", initNav);
safeInit("reveal", initReveal);
safeInit("scrollytelling", initScrollytelling);
safeInit("activeNav", initActiveNav);
safeInit("scrollTop", initScrollTop);
safeInit("sliders", initSliders);
safeInit("igSlider", initIgSlider);
safeInit("contactForm", initContactForm);
safeInit("studentAuth", initStudentAuth);
safeInit("entryGate", initEntryGate);
safeInit("counters", initCounters);
safeInit("detailsFocus", initDetailsFocus);
safeInit("viewportPause", initViewportPause);
safeInit("crtWarp", initCrtWarp);
safeInit("heroVideo", initHeroVideo);
safeInit("bookingPanel", initBookingPanel);
safeInit("fanSignup", initFanSignup);
safeInit("applyBar", initApplyBar);
safeInit("eventos", initEventos);
safeInit("hashJump", initHashJump);

// Inits que dependen de Supabase: esperar a que la config esté cargada (timeout: 5s)
function waitForSupabase(callback, { timeoutMs = 5000, intervalMs = 50 } = {}) {
  const start = Date.now();
  const tick = () => {
    if (window.MP_SUPABASE?.url && window.MP_SUPABASE?.anonKey) {
      callback();
      return;
    }
    if (Date.now() - start > timeoutMs) {
      console.warn("[init] Supabase config no se cargó en", timeoutMs, "ms — continuando sin él");
      callback();
      return;
    }
    setTimeout(tick, intervalMs);
  };
  tick();
}

waitForSupabase(() => {
  safeInit("home", initHome);
  safeInit("presskit", initPresskit);
  safeInit("clinicas", initClinicas);
  safeInit("bio", initBio);
});
