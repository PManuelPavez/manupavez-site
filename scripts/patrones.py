#!/usr/bin/env python3
"""Arma patrones-de-bateria.html con los patrones y textos de /beat.

Correr desde la raíz del repo después de cambiar beat/generos/*.json o beat/textos/*.md:
    python3 scripts/patrones.py
La página queda como HTML común para que los buscadores la lean entera, sin JavaScript.
"""
import html, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BEAT = ROOT / "beat"
URL = "https://manupavez.com/patrones-de-bateria.html"
TITLE = "Patrones de batería de house, tech house, progressive y techno"
DESC = ("Patrones de batería de house, tech house, progressive house y techno, casillero por casillero: "
        "BPM, dónde va cada golpe y por qué. Escuchalos y cambialos gratis.")
LEY = ("kick", "clap", "hat")

# Qué distingue a cada género. Si cambia un patrón en /beat, revisar que esto siga siendo cierto.
NOTAS = {
    "house": ("120 a 128", "El bajo se turna con el kick",
              "El bajo cae en el contratiempo, en los mismos casilleros que el hi-hat. El kick pega, el bajo contesta, y ninguno pisa al otro."),
    "tech-house": ("124 a 130", "Los huecos hacen el groove",
                   "El shaker se calla justo después de cada kick y el bajo va de a pares, sin repetir siempre el mismo dibujo. Lo que falta pesa tanto como lo que suena."),
    "progressive-house": ("118 a 126", "El bajo empuja sin parar",
                          "El bajo llena los tres casilleros entre un kick y el siguiente. El synth va cada tres pasos y se cruza con el pulso de cuatro: ahí aparece la sensación de avance."),
    "techno": ("125 a 140", "Pocas notas, mucha repetición",
               "El bajo entra pegado detrás del kick, y la percusión se agrupa de a tres. El synth toca solo dos veces por compás. La tensión sale de insistir, no de agregar."),
}


def e(s):
    return html.escape(str(s), quote=True)


def md(name):
    src = re.sub(r"<!--.*?-->", "", (BEAT / "textos" / f"{name}.md").read_text("utf-8"), flags=re.S)
    m = re.match(r"\s*---\n(.*?)\n---\n?(.*)", src, re.S)
    head, body = m.groups() if m else ("", src)
    corta = re.search(r"^corta:[ \t]*(.*)$", head, re.M)
    fmt = lambda t: re.sub(r"\*(.+?)\*", r"<em>\1</em>", re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", e(t)))
    ps = [f"<p>{fmt(p.strip())}</p>" for p in re.split(r"\n{2,}", body.strip()) if p.strip()]
    return (corta.group(1).strip() if corta else ""), "\n          ".join(ps)


def steps(p):
    return [i + 1 for i, c in enumerate(p) if c == "x"]


def en_palabras(p):
    s = steps(p)
    if len(s) == 16:
        return "todos los casilleros"
    return ", ".join(map(str, s[:-1])) + (" y " if len(s) > 1 else "") + str(s[-1])


def grid(filas):
    out = ['<div class="pt-row pt-row--nums" aria-hidden="true"><span></span><div class="pt-cells">'
           + "".join(f"<i>{n if n % 4 == 1 else ''}</i>" for n in range(1, 17)) + "</div></div>"]
    for f in filas:
        cells = "".join(f'<i class="{"on" if c == "x" else ""}"></i>' for c in f["patron"])
        ley = " pt-row--ley" if f["id"] in LEY else ""
        out.append(f'<div class="pt-row{ley}"><span class="pt-name">{e(f["label"].capitalize())}</span>'
                   f'<div class="pt-cells" role="img" aria-label="{e(f["label"].capitalize())}: {en_palabras(f["patron"])}">{cells}</div></div>')
    return "\n            ".join(out)


def link(g):
    rows = ",".join(f'{f["id"]}:{int(f["patron"].replace("x", "1").replace(".", "0"), 2):04x}' for f in g["filas"])
    return f'frequency-beat.html#g={g["id"]}&amp;b={g["bpm"]}&amp;p={rows}&amp;de=guia'


ids = [i for i in json.loads((BEAT / "generos.json").read_text("utf-8"))["generos"] if i in NOTAS]
generos = [{**json.loads((BEAT / "generos" / f"{i}.json").read_text("utf-8")), "id": i} for i in ids]

# La guía se apoya en que kick, clap y hi-hat son iguales en todos: si dejara de ser así, avisar.
for fila in LEY:
    if len({next(f["patron"] for f in g["filas"] if f["id"] == fila) for g in generos}) != 1:
        raise SystemExit(f"'{fila}' ya no es igual en todos los géneros: hay que reescribir la introducción.")

secciones = ""
for g in generos:
    rango, titulo, texto = NOTAS[g["id"]]
    detalle = "".join(f"<li><strong>{e(f['label'].capitalize())}:</strong> {en_palabras(f['patron'])}</li>" for f in g["filas"])
    secciones += f'''
      <section class="pt-genre" id="{g["id"]}" aria-labelledby="{g["id"]}-t">
        <div class="pt-genre__text">
          <h2 id="{g["id"]}-t">Patrón de {e(g["nombre"].lower())}</h2>
          <p class="pt-bpm"><strong>{g["bpm"]} BPM</strong> en este ejemplo. Suele ir de {rango}.</p>
          <h3>{titulo}</h3>
          <p>{texto}</p>
          <a class="mp-btn primary" href="{link(g)}">ESCUCHAR ESTE PATRÓN</a>
        </div>
        <div class="pt-genre__grid">
          <div class="pt-grid">
            {grid(g["filas"])}
          </div>
          <details class="pt-list">
            <summary>Ver los casilleros en números</summary>
            <ul>{detalle}</ul>
          </details>
        </div>
      </section>
'''

NOMBRES = {"kick": "El kick", "clap": "El clap", "hat": "El hi-hat", "shaker": "El shaker", "perc": "La percusión", "bass": "El bajo", "synth": "El synth"}
porques = ""
for k, nombre in NOMBRES.items():
    corta, body = md(k)
    if corta and body:
        porques += f'''
        <article class="pt-why__item">
          <h3>{nombre}</h3>
          <p class="pt-why__short">{e(corta)}</p>
          {body}
        </article>'''

schema = json.dumps({"@context": "https://schema.org", "@graph": [
    {"@type": "Article", "headline": TITLE, "description": DESC, "inLanguage": "es-AR", "url": URL,
     "image": "https://manupavez.com/img/og/og-beat.jpg", "datePublished": "2026-12-28", "isAccessibleForFree": True,
     "author": {"@type": "MusicGroup", "@id": "https://manupavez.com/#artista", "name": "Manu Pavez", "url": "https://manupavez.com/"}},
    {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Frequency Beat", "item": "https://manupavez.com/frequency-beat.html"},
        {"@type": "ListItem", "position": 2, "name": "Patrones de batería", "item": URL}]}]}, ensure_ascii=False)

csp = re.search(r'<meta http-equiv="Content-Security-Policy"[^>]+>', (ROOT / "frequency-beat.html").read_text("utf-8")).group(0)
nav = "".join(f'<a href="#{g["id"]}">{e(g["nombre"])}</a>' for g in generos)

page = f'''<!doctype html>
<!-- Generada por scripts/patrones.py con los datos de /beat. No editar a mano. -->
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>{TITLE} | Manu Pavez</title>
  <meta name="description" content="{DESC}" />
  <link rel="canonical" href="{URL}" />
  <meta property="og:site_name" content="Manu Pavez" />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="{URL}" />
  <meta property="og:locale" content="es_AR" />
  <meta property="og:title" content="{TITLE}" />
  <meta property="og:description" content="Dónde va cada golpe y por qué. Escuchalos y cambialos gratis." />
  <meta property="og:image" content="https://manupavez.com/img/og/og-beat.jpg" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  {csp}
  <meta name="theme-color" content="#0a0a0a" />
  <link rel="icon" type="image/png" href="logos/mp-cubo.png" />
  <link rel="apple-touch-icon" href="logos/apple-touch-icon.png" />
  <link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400..900&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="css/base.css" />
  <link rel="stylesheet" href="css/components.css" />
  <link rel="stylesheet" href="css/pages/beat.css" />
  <link rel="stylesheet" href="css/theme.css" />
  <link rel="stylesheet" href="css/pages/patrones.css" />
  <script type="application/ld+json">{schema}</script>
  <script type="module" src="js/supabase-config.js"></script>
  <script type="module" src="js/pages/patrones.js"></script>
</head>
<body data-page="patrones">
  <header class="beat-top">
    <a class="beat-top__brand" href="index.html">
      <img src="logos/mp-cubo.png" alt="" width="26" height="26" />
      <span>Manu Pavez</span>
    </a>
    <a class="mp-btn ghost small" href="frequency-beat.html">ARMAR UN GROOVE</a>
  </header>

  <main class="pt-main">
    <header class="pt-intro">
      <h1>Patrones de batería: house, tech house, progressive house y techno</h1>
      <p class="pt-lead">En estos cuatro ejemplos el kick, el clap y el hi-hat son iguales. Lo que separa a un género del otro es lo que ponés alrededor.</p>
      <p>Cada línea es un compás de 16 casilleros. En <span class="pt-key pt-key--ley">arena</span>, los tres golpes que se repiten en todos. En <span class="pt-key">turquesa</span>, lo que cambia.</p>
      <nav class="pt-nav" aria-label="Géneros">{nav}</nav>
    </header>
{secciones}
      <section class="pt-why" aria-labelledby="porque-t">
        <h2 id="porque-t">Por qué cada golpe va donde va</h2>
        <div class="pt-why__list">{porques}
        </div>
      </section>

      <section class="pt-daw" aria-labelledby="daw-t">
        <h2 id="daw-t">Cómo pasarlo a tu programa</h2>
        <ol>
          <li>Poné el tempo del género y creá un clip de un compás en 4/4.</li>
          <li>Elegí la grilla en 1/16: te quedan 16 casilleros, igual que acá.</li>
          <li>Los casilleros 1, 5, 9 y 13 son los cuatro tiempos. Empezá por el kick y ubicá el resto desde ahí.</li>
          <li>Cuando ya suene, cambiá la percusión. Ahí empieza a ser tuyo.</li>
        </ol>
      </section>

      <section class="pt-cta" aria-labelledby="cta-t">
        <h2 id="cta-t">El groove ya está. ¿Y el track?</h2>
        <p>Un compás que funciona es un comienzo. Lo difícil es decidir qué viene después. Eso es lo que trabajamos en Frequency Lab, sobre tu propio proyecto.</p>
        <div class="pt-cta__btns">
          <a class="mp-btn primary" href="clinicas.html">CONOCER EL LAB</a>
          <a class="mp-btn ghost" href="frequency-beat.html">ARMAR UN GROOVE DESDE CERO</a>
        </div>
      </section>
  </main>
</body>
</html>
'''
(ROOT / "patrones-de-bateria.html").write_text(page, "utf-8")
print("patrones-de-bateria.html listo")
