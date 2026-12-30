// booking.html — la página para productores: sets, formatos, fechas libres y pedido.
// También es el destino de las historias de Instagram: carga solo lo necesario.
import { initContactForm } from "../features/forms.js";
import { initHeroVideo } from "../features/bookingFlyer.js";
import { initBookingCalendar } from "../features/bookingCalendar.js";
import { initSetPicker } from "../features/setVideo.js";
import { initAnalytics } from "../core/analytics.js";

for (const [name, fn] of [["analytics", initAnalytics], ["contactForm", initContactForm], ["heroVideo", initHeroVideo], ["sets", initSetPicker], ["calendar", initBookingCalendar]]) {
  try {
    fn();
  } catch (e) {
    console.error(`[init:${name}]`, e);
  }
}
