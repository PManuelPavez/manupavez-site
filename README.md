# manupavez.com

Sitio de Manu Pavez (artista) + **Frequency Lab**: portal de alumnos, shop y pagos.
HTML/CSS/JS sin build, publicado en GitHub Pages. Backend en Supabase (Postgres + Auth + Edge Functions).

## Estructura

```
/                       Una página por URL (no se mueven: sus links están en mails, QRs e Instagram)
│
│  Públicas
│  index.html           Home (+ en/ en inglés)
│  booking.html         Landing de booking para historias de Instagram (+ en/)
│  bio.html · presskit.html
│  clinicas.html        Frequency Lab (popup de entrada: aplicar / soy alumno)
│  aplicar.html         Landing del link de Instagram (form de aplicación)
│  frequency-beat.html  Secuenciador educativo (contenido en beat/)
│  shop.html            Sesiones y servicios (MercadoPago)
│  baja.html            Darse de baja de los mails
│  404.html
│
│  Entradas (se reutilizan para cada fecha)
│  pergamino.html       Venta de entradas del evento
│  ventas.html          Panel de ventas (admin)
│  puerta.html          Control en la puerta
│  conteo.html          Conteo para el boliche (link sin PIN)
│
│  Privadas (no indexadas)
│  alumnos.html         Espacio del alumno (login por PIN)
│  admin.html           Panel del Lab
│
│  eventos.json         Fechas (lo genera sync-fechas) · CNAME · robots.txt · sitemap.xml
│
├─ css/                 theme → base → layout → components → pages/<página>.css
├─ js/
│  ├─ main.js           Entrada del sitio público (inicializa features por página)
│  ├─ supabase-config.js  URL + anon key (públicas) + site key de Turnstile (pública)
│  ├─ core/             Utilidades (DOM, motion, observers, i18n, analytics)
│  ├─ data/             Acceso a datos (Supabase, lab.js, leads)
│  ├─ features/         Módulos de UI reutilizables (portal, PIN, Turnstile, sliders…)
│  ├─ pages/            Lógica por página
│  └─ ui/               Renderers
├─ img/ · logos/ · video/   Imágenes y videos (optimizados)
├─ beat/                Samples y textos de Frequency Beat (se editan sin código)
├─ data/                music.json · youtube.json (los genera sync-music)
├─ en/                  Versión en inglés de home, booking y bio
│
├─ supabase/            ⚠ NO se publica
│  ├─ migrations/       Esquema, RLS y funciones (en orden)
│  └─ functions/        Edge Functions (ver abajo)
├─ scripts/             ⚠ NO se publica · sync de música, fechas y Apps Script de finanzas
├─ docs/                ⚠ NO se publica · guías internas y promotores
└─ .github/workflows/   deploy-pages · sync-music · sync-fechas
```

## Publicación

`deploy-pages.yml` publica **solo** páginas, `css/ js/ img/ logos/ video/ data/ en/ beat/`, `eventos.json`, `CNAME`, `robots.txt` y `sitemap.xml`.
Todo lo interno (supabase, scripts, docs) queda en el repo pero **no** en manupavez.com.
Requisito único: *Settings → Pages → Source: GitHub Actions*.

El push lo hace Manu, a mano.

## Seguridad (resumen)

- **Cero secretos en el repo.** El navegador solo tiene la anon key y la site key de Turnstile (públicas por diseño).
- **RLS en todas las tablas.** Cada alumno ve solo lo suyo y solo con acceso vigente; el admin ve todo.
- **Login:** PIN de 6 dígitos (HMAC con clave en Vault, 5 intentos por conexión, 20 por hora en total, Turnstile).
  Magic link como respaldo. Un email que no es alumno no puede crear cuenta (control en la base).
- **Pagos:** el monto en ARS lo calcula el servidor (dólar MEP fijado en la orden). El webhook valida la
  firma de MercadoPago, vuelve a consultar el pago en su API y procesa cada pago una sola vez.
- **CSP estricta** en `alumnos`, `admin` y `shop`.

### Secretos (Supabase → Edge Functions → Secrets)

| Secreto | Para qué |
|---|---|
| `NOTION_TOKEN` | Sync de Notion (solo lectura) |
| `RESEND_API_KEY` | Mails al admin |
| `TURNSTILE_SECRET_KEY` | Anti-bots en PIN y shop |
| `MP_ACCESS_TOKEN` · `MP_WEBHOOK_SECRET` | MercadoPago |

Los secretos de cron (`notion_sync_secret`, `lab_notify_secret`) y la clave de PINs (`pin_pepper`) se
generan dentro de la base, en Vault: nadie los ve ni los copia.

## Edge Functions

| Función | Quién la llama | Qué hace |
|---|---|---|
| `notion-sync` | cron cada hora · botón del panel | Copia alumnos y sesiones de Notion |
| `notion-file` | portal del alumno | Link fresco a archivos subidos a Notion |
| `pin-login` | popup / `alumnos` | Login por PIN |
| `lab-notify` | cron cada 5 min (solo si hay novedades) | Mail al admin: tracks y misiones |
| `lab-apply` | `aplicar` · `clinicas` | Guarda cada aplicación al Lab |
| `lab-followup` | cron | Un mail de seguimiento a quien aplicó y no compró |
| `lab-mail-sample` | a mano | Manda a Manu un ejemplo de los mails del Lab |
| `mp-checkout` | `shop` · panel (link especial) | Crea la orden y el link de MercadoPago |
| `mp-webhook` | MercadoPago | Confirma el pago y activa lo que corresponde |
| `order-mark-paid` | panel | Marca una orden como pagada a mano |
| `finance-sheet` | al pagarse una orden | Agrega la fila a la planilla de finanzas |
| `waitlist-mail` | admin (Lista de espera) | Escribe a quienes esperan un lugar en un plan del Lab |
| `booking-lead` | web (formulario de booking) | Guarda el pedido de fecha en el panel |
| `fans-subscribe` | web ("Avisame de nuevas fechas") | Manda el mail de confirmación; `confirmar.html` completa el alta |
| `tickets-checkout` | página de entradas | Compra de entradas y lista de espera |
| `tickets-webhook` | MercadoPago | Confirma el pago de entradas |
| `tickets-resend` | panel de ventas | Reenvía el mail "Estás en la lista" |
| `tickets-change-notice` | panel de ventas | Avisa cambio de fecha o lugar |
| `tickets-sample` | a mano | Manda a Manu un ejemplo del mail de entrada |
| `send-lead-email` | — (sin uso: los forms usan FormSubmit) | Mail de leads (Resend) |

Deploy de una función (desde la raíz):
`supabase functions deploy <nombre> --project-ref psnprhzowknhfylvgcci --use-api --no-verify-jwt`

## Desarrollo local

```
npm run dev          # http://localhost:5173
```

## Tareas automáticas

| Qué | Dónde | Frecuencia |
|---|---|---|
| Música y números (Spotify/YouTube → `data/`, cada uno por separado) | GitHub Actions `sync-music` | diaria |
| Fechas (Google Sheet → `eventos.json`) | GitHub Actions `sync-fechas` | diaria |
| Notion → portal de alumnos | Supabase cron | cada hora |
| Avisos al admin | Supabase cron | cada 5 min |
| Vencer órdenes sin pagar | Supabase cron | diaria |

Guía de uso para el día a día: `docs/COMO-USAR-LA-WEB.md`.
