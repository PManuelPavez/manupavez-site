// adminMusic.js — Panel → Música: temas a la venta (lowtide.html), sus archivos y las entregas.
// Tapa y fragmento van al espacio público; los archivos completos, al privado.
import { supabase } from "../data/supabaseClient.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PUBLIC = "musica-publica";
const PRIVATE = "musica-privada";
const MB = 1048576;
const TYPES = { mp3: "audio/mpeg", wav: "audio/wav", aif: "audio/aiff", aiff: "audio/aiff", flac: "audio/flac", zip: "application/zip" };
const MAIL = { pending: "Por salir", sending: "Saliendo", sent: "Enviado", failed: "No salió" };
const ext = (name) => name.split(".").pop().toLowerCase();
const mb = (b) => `${(b / MB).toLocaleString("es-AR", { maximumFractionDigits: 1 })} MB`;
const slugify = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "tema";

let list = [];
let say = () => {};
let reloadShop = async () => {};
let form;
const uploaded = new WeakSet(); // si algo falla a mitad de camino, al reintentar no se suben dos veces

// Falla con un mensaje claro; "sin filas" en un cambio = la sesión venció
function must({ data, error }, what, rows = false) {
  if (error || (rows && !data?.length)) throw new Error(`${what}: ${error?.message || "volvé a entrar al panel"}`);
  return data;
}

// Tapa cuadrada de 1000 px en JPG, recortada al centro: liviana sin que Manu la prepare
async function squareJpg(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error("No pude leer la tapa. Probá con un JPG o PNG."); }
  const side = Math.min(bmp.width, bmp.height);
  const size = Math.min(side, 1000);
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  canvas.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.86));
  if (!blob) throw new Error("No pude preparar la tapa. Probá con otra imagen.");
  return blob;
}

async function upload(bucket, path, body, contentType) {
  must(await supabase.storage.from(bucket).upload(path, body, { contentType, cacheControl: "31536000" }), "No se pudo subir el archivo");
  return path;
}

const tracksOf = (id) => list.filter((t) => t.release.ep_id === id);
const hasFiles = (p) => p.files.length > 0 || tracksOf(p.id).some((t) => t.files.length);

function render() {
  $("[data-music-list]").innerHTML = list.length ? list.map((p) => {
    const ep = list.find((x) => x.id === p.release.ep_id);
    const tracks = tracksOf(p.id);
    // La tapa es la del EP, y los fragmentos y archivos son los de los tracks
    const missing = [!ep && !p.release.cover_path && "tapa", !tracks.length && !p.release.preview_path && "fragmento", !hasFiles(p) && "archivos"].filter(Boolean);
    return `<li class="admin-product${p.active ? "" : " is-hidden"}" data-music-id="${esc(p.id)}">
      <div class="admin-product__info"><strong>${esc(p.name)}</strong>
        <small>USD ${esc(Number(p.price_usd).toLocaleString("es-AR"))}, ${p.active ? "a la venta" : "oculto"}${ep ? `. Track de ${esc(ep.name)}` : tracks.length ? `. EP de ${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}` : ""}${missing.length ? `. Falta: ${missing.join(", ")}` : ""}</small></div>
      <button type="button" class="mp-btn ghost small" data-music-edit>EDITAR</button>
    </li>`;
  }).join("") : `<li class="admin-product">Todavía no cargaste ningún tema.</li>`;
}

function renderFiles(p) {
  $("[data-music-files]").innerHTML = (p?.files || []).map((f) => `<li>${esc(f.name)} <small>${mb(f.size_bytes)}</small>
    <button type="button" class="mp-btn danger small" data-music-file-del="${esc(f.id)}" aria-label="Quitar ${esc(f.name)}">QUITAR</button></li>`).join("");
}

function closeForm() { form.reset(); form.elements.namedItem("id").value = ""; form.hidden = true; renderFiles(null); }
function openForm(p) {
  closeForm();
  const f = form.elements;
  // Un EP no puede ser parte de otro: solo se ofrecen los que no son tracks
  const eps = p && tracksOf(p.id).length ? [] : list.filter((x) => x.id !== p?.id && !x.release.ep_id);
  $("[data-music-eps]").innerHTML = `<option value="">No: es un EP o un tema suelto</option>${eps.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}`;
  if (p) {
    f.namedItem("id").value = p.id;
    f.namedItem("name").value = p.name;
    f.namedItem("price").value = p.price_usd ?? "";
    f.namedItem("description").value = p.description || "";
    f.namedItem("active").checked = p.active;
    f.namedItem("owned").checked = p.active;
    for (const k of ["genre", "bpm", "music_key", "released_on", "ep_id", "track_no"]) f.namedItem(k).value = p.release[k] ?? "";
    renderFiles(p);
  }
  form.hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
  f.namedItem("name").focus({ preventScroll: true });
}

export async function loadMusic() {
  const [prods, orders] = await Promise.all([
    supabase.from("products").select("id,slug,name,description,price_usd,active,music_releases(genre,bpm,music_key,released_on,cover_path,preview_path,ep_id,track_no,music_files(id,name,path,size_bytes))").eq("category", "musica").order("sort", { ascending: false }),
    supabase.from("orders").select("id,buyer_name,buyer_email,product_name,paid_at,products!inner(category),music_deliveries(status,downloads,emailed_at,last_error)").eq("products.category", "musica").eq("status", "paid").order("paid_at", { ascending: false }).limit(100),
  ]);
  if (prods.error) { $("[data-music-list]").innerHTML = `<li class="admin-product">No se pudieron cargar los temas.</li>`; throw prods.error; }
  list = prods.data.map((p) => ({ ...p, release: p.music_releases || {}, files: p.music_releases?.music_files || [] }));
  render();
  $("[data-music-deliveries]").innerHTML = orders.error
    ? `<tr><td colspan="5" class="admin-empty">No se pudieron cargar las entregas.</td></tr>`
    : orders.data.length ? orders.data.map((o) => {
      const d = o.music_deliveries || { status: "pending", downloads: 0 };
      return `<tr>
        <th scope="row">${esc(o.buyer_name)}<small>${esc(o.buyer_email)}</small></th>
        <td>${esc(o.product_name)}</td>
        <td>${esc(MAIL[d.status])}${d.last_error ? `<small>${esc(d.last_error)}</small>` : ""}</td>
        <td>${esc(d.downloads)} de 30</td>
        <td class="admin-actions"><button type="button" class="mp-btn ghost small" data-music-resend="${esc(o.id)}" data-mail="${esc(o.buyer_email)}">REENVIAR LINK</button>
          <button type="button" class="mp-btn ghost small" data-copy="https://manupavez.com/descarga.html?orden=${esc(o.id)}">COPIAR LINK</button></td>
      </tr>`;
    }).join("") : `<tr><td colspan="5" class="admin-empty">Todavía no se vendió ningún tema.</td></tr>`;
}

async function createProduct(fields) {
  const { data: last } = await supabase.from("products").select("sort").order("sort", { ascending: false }).limit(1).maybeSingle();
  const base = slugify(fields.name);
  for (let n = 1; n <= 5; n++) {
    const res = await supabase.from("products").insert({
      ...fields, active: false, slug: n === 1 ? base : `${base}-${n}`, category: "musica", kind: "service", max_qty: 1, sort: (last?.sort ?? 0) + 10,
    }).select("id").single();
    if (res.error?.code === "23505") continue;
    return must(res, "No se pudo crear el tema").id;
  }
  throw new Error("Ya hay varios temas con ese nombre. Cambialo un poco.");
}

async function save() {
  const f = form.elements;
  const val = (k) => f.namedItem(k).value.trim();
  const picked = (k) => [...f.namedItem(k).files];
  const current = list.find((p) => p.id === val("id"));
  const active = f.namedItem("active").checked;
  const [cover] = picked("cover");
  const [preview] = picked("preview");
  const files = picked("files");
  const price = Number(val("price"));
  const bpm = val("bpm") ? Number(val("bpm")) : null;
  const trackNo = val("track_no") ? Number(val("track_no")) : null;

  // Todo se revisa antes de subir nada
  if (val("name").length < 2) throw new Error("Poné el nombre del tema.");
  if (!(price > 0)) throw new Error("Poné un precio.");
  if (bpm !== null && !(Number.isInteger(bpm) && bpm >= 40 && bpm <= 250)) throw new Error("El BPM va de 40 a 250, sin decimales.");
  if (trackNo !== null && !(Number.isInteger(trackNo) && trackNo >= 1 && trackNo <= 40)) throw new Error("El número de track va de 1 a 40.");
  if (preview && (ext(preview.name) !== "mp3" || preview.size > 6 * MB)) throw new Error("El fragmento tiene que ser un MP3 de hasta 6 MB.");
  for (const x of files) {
    if (!TYPES[ext(x.name)]) throw new Error(`${x.name}: usá MP3, WAV, AIFF, FLAC o ZIP.`);
    if (x.size > 50 * MB) throw new Error(`${x.name} pesa ${mb(x.size)} y el máximo es 50 MB. Probá exportarlo en FLAC.`);
  }
  if (active && !f.namedItem("owned").checked) throw new Error("Para ponerlo a la venta, confirmá que tenés los derechos.");
  if (active && !files.length && !(current && hasFiles(current))) throw new Error("Para ponerlo a la venta, subí al menos un archivo. Si es un EP, dejalo oculto, cargá sus tracks y después ponelo a la venta.");

  const fields = { name: val("name"), description: val("description") || null, price_usd: Math.round(price * 100) / 100, unit: val("ep_id") ? "track" : "unidad" };
  const id = current?.id || await createProduct(fields);
  f.namedItem("id").value = id; // si algo falla más abajo, al reintentar no se crea dos veces
  const release = { product_id: id, bpm, track_no: trackNo, ep_id: val("ep_id") || null };
  for (const k of ["genre", "music_key", "released_on"]) release[k] = val(k) || null;
  must(await supabase.from("music_releases").upsert(release).select("product_id"), "No se pudo guardar el tema", true);
  if (!current) list.push({ id, ...fields, active: false, release, files: [] });

  // Nombre nuevo en cada subida: así nadie sigue viendo la tapa vieja guardada en su navegador
  const paths = {};
  if (cover) { say("Subiendo la tapa…"); paths.cover_path = await upload(PUBLIC, `${id}/${crypto.randomUUID()}.jpg`, await squareJpg(cover), "image/jpeg"); }
  if (preview) { say("Subiendo el fragmento…"); paths.preview_path = await upload(PUBLIC, `${id}/${crypto.randomUUID()}.mp3`, preview, "audio/mpeg"); }
  if (cover || preview) {
    must(await supabase.from("music_releases").update(paths).eq("product_id", id).select("product_id"), "No se pudo guardar el tema", true);
    const old = Object.keys(paths).map((k) => current?.release[k]).filter(Boolean);
    if (old.length) await supabase.storage.from(PUBLIC).remove(old);
  }
  for (const [i, x] of files.entries()) {
    if (uploaded.has(x)) continue;
    say(`Subiendo ${x.name} (${i + 1} de ${files.length})…`);
    const path = await upload(PRIVATE, `${id}/${crypto.randomUUID()}.${ext(x.name)}`, x, TYPES[ext(x.name)]);
    const row = await supabase.from("music_files").insert({ product_id: id, path, name: x.name.slice(-160), size_bytes: x.size }).select("id");
    if (row.error) await supabase.storage.from(PRIVATE).remove([path]);
    must(row, `No se pudo guardar ${x.name}`, true);
    uploaded.add(x);
  }
  // La visibilidad va al final: nunca se vende un tema a medio cargar
  must(await supabase.from("products").update({ ...fields, active, updated_at: new Date().toISOString() }).eq("id", id).select("id"), "No se pudo guardar el tema", true);
  return `${fields.name}: guardado${active ? " y a la venta" : ", oculto"}.`;
}

async function removeFile(fileId) {
  const p = list.find((x) => x.files.some((f) => f.id === fileId));
  const file = p?.files.find((f) => f.id === fileId);
  if (!file) return;
  const ep = list.find((x) => x.id === p.release.ep_id);
  if (p.files.length === 1 && (p.active || (ep?.active && tracksOf(ep.id).filter((t) => t.files.length).length === 1))) { say("Es el único archivo y el tema está a la venta. Subí el nuevo primero.", true); return; }
  if (!confirm(`¿Quitar "${file.name}"? Quienes ya compraron tampoco lo van a poder descargar. No se puede deshacer.`)) return;
  must(await supabase.from("music_files").delete().eq("id", fileId).select("id"), "No se pudo quitar", true);
  await supabase.storage.from(PRIVATE).remove([file.path]);
  p.files = p.files.filter((f) => f.id !== fileId);
  renderFiles(p);
  render();
  say(`${file.name}: quitado.`);
}

export function initMusic(opts) {
  ({ say, reloadShop } = opts);
  form = $("[data-music-form]");
  $("[data-music-new]").addEventListener("click", () => openForm(null));
  $("[data-music-cancel]").addEventListener("click", closeForm);
  $("[data-music-list]").addEventListener("click", (e) => {
    const row = e.target.closest("[data-music-edit]")?.closest("[data-music-id]");
    if (row) openForm(list.find((p) => p.id === row.dataset.musicId));
  });
  $("[data-music-files]").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-music-file-del]");
    if (btn) removeFile(btn.dataset.musicFileDel).catch((err) => say(err.message, true));
  });
  $("[data-music-deliveries]").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-music-resend]");
    if (!btn || !confirm(`¿Mandar de nuevo el link de descarga a ${btn.dataset.mail}?`)) return;
    btn.disabled = true;
    const { data, error } = await supabase.rpc("music_resend", { p_order: btn.dataset.musicResend });
    btn.disabled = false;
    if (error || !data) { say("No se pudo reenviar. Si está saliendo ahora, esperá unos minutos.", true); return; }
    say("Listo: el mail sale en los próximos 5 minutos.");
    loadMusic().catch(() => {});
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("[data-music-submit]");
    btn.disabled = true;
    try {
      const done = await save();
      closeForm();
      await Promise.all([loadMusic(), reloadShop()]);
      say(done);
    } catch (err) {
      say(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });
}
