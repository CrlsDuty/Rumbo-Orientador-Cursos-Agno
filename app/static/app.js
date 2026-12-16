import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { marked } from "https://cdn.jsdelivr.net/npm/marked@15/+esm";
import DOMPurify from "https://cdn.jsdelivr.net/npm/dompurify@3/+esm";

const $ = (id) => document.getElementById(id);
const estado = { supa: null, sesion: null, actual: null, modo: "login", ocupado: false };

DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); }
});
const md = (t) => DOMPurify.sanitize(marked.parse(t || ""));

// ---------------------------------------------------------------- API
async function api(ruta, opciones = {}) {
  const { data } = await estado.supa.auth.getSession();
  const resp = await fetch(ruta, {
    ...opciones,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token}` },
  });
  if (resp.status === 401) { await estado.supa.auth.signOut(); throw new Error("Tu sesión venció."); }
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.detail?.[0]?.msg || err.detail || `Error ${resp.status}`);
  }
  return resp.status === 204 ? null : resp.json();
}

// ---------------------------------------------------------------- acceso
function modo(m) {
  estado.modo = m;
  $("tab-login").setAttribute("aria-selected", m === "login");
  $("tab-registro").setAttribute("aria-selected", m === "registro");
  document.querySelector(".solo-registro").hidden = m !== "registro";
  $("btn-acceso").textContent = m === "login" ? "Entrar" : "Crear cuenta";
  $("form-acceso").password.autocomplete = m === "login" ? "current-password" : "new-password";
  $("aviso-acceso").textContent = "";
}

async function acceder(ev) {
  ev.preventDefault();
  const f = ev.target, aviso = $("aviso-acceso");
  const email = f.email.value.trim(), password = f.password.value;
  $("btn-acceso").disabled = true; aviso.className = "aviso"; aviso.textContent = "Un momento…";
  try {
    if (estado.modo === "registro") {
      const { data, error } = await estado.supa.auth.signUp({
        email, password, options: { data: { nombre: f.nombre.value.trim() } },
      });
      if (error) throw error;
      if (!data.session) {
        aviso.className = "aviso ok";
        aviso.textContent = "Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.";
        modo("login"); return;
      }
    } else {
      const { error } = await estado.supa.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (e) {
    aviso.className = "aviso error";
    aviso.textContent = traducir(e.message);
  } finally { $("btn-acceso").disabled = false; }
}

function traducir(m) {
  if (/invalid login/i.test(m)) return "Correo o contraseña incorrectos.";
  if (/already registered/i.test(m)) return "Ese correo ya tiene una cuenta. Inicia sesión.";
  if (/not confirmed/i.test(m)) return "Confirma tu correo antes de iniciar sesión.";
  if (/password/i.test(m)) return "La contraseña debe tener al menos 8 caracteres.";
  return m;
}

// ---------------------------------------------------------------- conversaciones
async function cargarLista() {
  const convs = await api("/api/conversaciones");
  const lista = $("lista");
  lista.replaceChildren();
  if (!convs.length) {
    const p = document.createElement("p"); p.className = "lista-vacia";
    p.textContent = "Aún no tienes conversaciones."; lista.append(p);
  }
  for (const c of convs) {
    const b = document.createElement("button");
    b.className = "item" + (c.thread_id === estado.actual ? " activo" : "");
    b.dataset.id = c.thread_id;
    const t = document.createElement("span"); t.className = "item-titulo"; t.textContent = c.titulo;
    const f = document.createElement("span"); f.className = "item-fecha";
    f.textContent = new Date(c.actualizada).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" });
    b.append(t, f);
    b.onclick = () => abrir(c.thread_id);
    lista.append(b);
  }
}

function nueva() {
  estado.actual = null;
  $("titulo-chat").textContent = "Nueva conversación";
  $("btn-borrar").hidden = true;
  $("mensajes").replaceChildren($("t-vacio").content.cloneNode(true));
  $("mensajes").querySelectorAll(".sugerencias button").forEach((b) =>
    (b.onclick = () => { $("entrada").value = b.textContent; $("form-mensaje").requestSubmit(); }));
  marcarActiva(); cerrarMenu(); $("entrada").focus();
}

async function abrir(id) {
  cerrarMenu();
  try {
    const conv = await api(`/api/conversaciones/${id}`);
    estado.actual = id;
    $("titulo-chat").textContent = conv.titulo;
    $("btn-borrar").hidden = false;
    $("mensajes").replaceChildren();
    conv.mensajes.forEach(pintar);
    if (!conv.mensajes.length) nueva();
    marcarActiva(); bajar();
  } catch (e) { toast(e.message); }
}

async function borrar() {
  if (!estado.actual || !confirm("¿Eliminar esta conversación y su historial? No se puede deshacer.")) return;
  await api(`/api/conversaciones/${estado.actual}`, { method: "DELETE" });
  nueva(); cargarLista();
}

function marcarActiva() {
  document.querySelectorAll(".item").forEach((b) => b.classList.toggle("activo", b.dataset.id === estado.actual));
}

// ---------------------------------------------------------------- mensajes
function pintar(m) {
  const art = document.createElement("article");
  art.className = `msg ${m.rol}`;
  const cuerpo = document.createElement("div");
  cuerpo.className = "cuerpo";
  if (m.rol === "usuario") cuerpo.textContent = m.texto; else cuerpo.innerHTML = md(m.texto);
  art.append(cuerpo);
  if (m.herramientas?.length) {
    const h = document.createElement("div"); h.className = "herramientas";
    m.herramientas.forEach((n) => { const s = document.createElement("span"); s.textContent = n; h.append(s); });
    art.prepend(h);
  }
  if (m.aviso) {
    const a = document.createElement("p"); a.className = "aviso-cita"; a.textContent = "⚠ " + m.aviso;
    art.append(a);
  }
  if (m.fuentes?.length) {
    const d = document.createElement("details"); d.className = "fuentes";
    const s = document.createElement("summary"); s.textContent = `Fuentes consultadas (${m.fuentes.length})`;
    d.append(s);
    const ol = document.createElement("ol");
    for (const f of m.fuentes) {
      const li = document.createElement("li");
      const b = document.createElement("b"); b.textContent = `[${f.n}] ${f.fuente}`;
      const sim = document.createElement("span"); sim.className = "sim"; sim.textContent = ` · similitud ${f.similitud}`;
      const q = document.createElement("q"); q.textContent = f.extracto;
      li.append(b, sim, q); ol.append(li);
    }
    d.append(ol); art.append(d);
  }
  $("mensajes").querySelector(".vacio")?.remove();
  $("mensajes").append(art);
  return art;
}

async function enviar(ev) {
  ev.preventDefault();
  const entrada = $("entrada"), texto = entrada.value.trim();
  if (!texto || estado.ocupado) return;
  estado.ocupado = true; $("btn-enviar").disabled = true;
  entrada.value = ""; ajustar();
  pintar({ rol: "usuario", texto });
  const cargando = pintar({ rol: "asistente", texto: "" });
  cargando.classList.add("pensando");
  cargando.querySelector(".cuerpo").innerHTML = "<span class='puntos'><i></i><i></i><i></i></span> Consultando guías y fuentes…";
  bajar();
  try {
    if (!estado.actual) {
      const c = await api("/api/conversaciones", { method: "POST" });
      estado.actual = c.thread_id; $("btn-borrar").hidden = false;
    }
    const r = await api(`/api/conversaciones/${estado.actual}/mensajes`, {
      method: "POST", body: JSON.stringify({ texto }),
    });
    cargando.remove(); pintar(r);
    $("titulo-chat").textContent = r.titulo;
    cargarLista();
  } catch (e) {
    cargando.classList.remove("pensando"); cargando.classList.add("fallo");
    cargando.querySelector(".cuerpo").textContent = e.message;
  } finally {
    estado.ocupado = false; $("btn-enviar").disabled = false; bajar(); entrada.focus();
  }
}

// ---------------------------------------------------------------- utilidades
const bajar = () => { const m = $("mensajes"); m.scrollTop = m.scrollHeight; };
function ajustar() { const e = $("entrada"); e.style.height = "auto"; e.style.height = Math.min(e.scrollHeight, 180) + "px"; }
function cerrarMenu() { document.body.classList.remove("menu-abierto"); }
function toast(t) {
  const d = document.createElement("div"); d.className = "toast"; d.textContent = t;
  document.body.append(d); setTimeout(() => d.remove(), 4000);
}

async function mostrar(sesion) {
  estado.sesion = sesion;
  $("vista-acceso").hidden = !!sesion;
  $("vista-chat").hidden = !sesion;
  if (!sesion) { modo("login"); return; }
  $("quien").textContent = sesion.user.user_metadata?.nombre || sesion.user.email;
  nueva();
  try { await cargarLista(); } catch (e) { toast(e.message); }
}

async function iniciar() {
  const cfg = await (await fetch("/api/config")).json();
  estado.supa = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  $("tab-login").onclick = () => modo("login");
  $("tab-registro").onclick = () => modo("registro");
  $("form-acceso").onsubmit = acceder;
  $("form-mensaje").onsubmit = enviar;
  $("btn-nueva").onclick = nueva;
  $("btn-borrar").onclick = borrar;
  $("btn-salir").onclick = () => estado.supa.auth.signOut();
  $("btn-menu").onclick = () => document.body.classList.toggle("menu-abierto");
  $("entrada").addEventListener("input", ajustar);
  $("entrada").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("form-mensaje").requestSubmit(); }
  });
  const { data } = await estado.supa.auth.getSession();
  await mostrar(data.session);
  estado.supa.auth.onAuthStateChange((evento, sesion) => {
    if (evento === "SIGNED_IN" && estado.sesion?.user.id === sesion?.user.id) return;
    if (evento === "SIGNED_IN" || evento === "SIGNED_OUT") mostrar(sesion);
  });
}

iniciar();
