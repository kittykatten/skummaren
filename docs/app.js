import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

export const APP_VERSION = "1.0";

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
// Flera appar delar adressen kittykatten.github.io, så allt som sparas lokalt får ett prefix.
const LS = "skummaren:";

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let me = JSON.parse(localStorage.getItem(LS + "user") || "null");
let prefs = null;

// ---------- Hjälpare ----------
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}
function check({ error }) {
  if (error) { console.error(error); toast("Något gick fel, försök igen"); throw error; }
}
const dataCache = {};
async function data(name) {
  if (!dataCache[name]) {
    dataCache[name] = fetch(`data/${name}.json`, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error("Listan är inte hämtad än");
      return r.json();
    }).catch((e) => { delete dataCache[name]; throw e; });
  }
  return dataCache[name];
}
const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const fmtPrice = (p) => p == null ? "" : `${Number(p).toLocaleString("sv-SE", { minimumFractionDigits: Number(p) % 1 ? 2 : 0 })} kr`;
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function productCard(p, { badge = "", unread = false } = {}) {
  const soon = p.launch_date && p.launch_date > today();
  const meta = [p.cat3 || p.cat2, p.volume_ml && `${p.volume_ml} ml`, p.abv != null && `${String(p.abv).replace(".", ",")} %`].filter(Boolean).join(" · ");
  return `
    <a class="card product${unread ? " unread" : ""}" href="https://www.systembolaget.se/${esc(p.number)}" target="_blank" rel="noopener">
      ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : `<div class="noimg"></div>`}
      <div>
        ${badge}${soon ? ` <span class="badge soon">Släpps ${esc(fmtDate(p.launch_date))}</span>` : ""}
        <div class="producer">${esc(p.producer)}</div>
        <div class="name">${esc(p.name_thin || p.name)}</div>
        <div class="meta">${esc(meta)}</div>
        <div class="meta"><span class="price">${esc(fmtPrice(p.price))}</span> · Nr ${esc(p.number)}</div>
      </div>
    </a>`;
}

// ---------- Vem är du? ----------
async function renderWho() {
  $("#tabs").hidden = true;
  $("#who").hidden = true;
  view.innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
  const { data: users, error } = await db.from("users").select("id, name").order("name");
  if (error) { view.innerHTML = `<div class="notice">Kunde inte nå databasen.</div>`; return; }
  view.innerHTML = `
    <h1>Vem är du?</h1>
    <div class="names">
      ${users.map((u) => `<button class="btn ghost" data-id="${esc(u.id)}" data-name="${esc(u.name)}">${esc(u.name)}</button>`).join("")}
    </div>
    <h2>Ny</h2>
    <form id="newname" class="row">
      <input class="input grow" name="name" placeholder="Namn" maxlength="30" autocomplete="given-name" required>
      <button class="btn amber">Lägg till</button>
    </form>`;
  view.querySelectorAll(".names button").forEach((b) => b.onclick = () => choose({ id: b.dataset.id, name: b.dataset.name }));
  $("#newname").onsubmit = async (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim();
    if (!name) return;
    if (users.some((u) => u.name.toLowerCase() === name.toLowerCase())) return toast("Namnet finns redan");
    const { data: user, error } = await db.from("users").insert({ name }).select("id, name").single();
    check({ error });
    check(await db.from("prefs").upsert({ user_id: user.id }));
    choose(user);
  };
}

function choose(user) {
  me = user;
  localStorage.setItem(LS + "user", JSON.stringify(user));
  prefs = null;
  if (location.hash === "#nytt") route(); else location.hash = "#nytt";
}

async function loadPrefs() {
  if (prefs) return prefs;
  const { data: row } = await db.from("prefs").select("*").eq("user_id", me.id).maybeSingle();
  if (row) return (prefs = row);
  const { data: created, error } = await db.from("prefs").upsert({ user_id: me.id }).select("*").single();
  check({ error });
  return (prefs = created);
}
async function savePrefs(patch) {
  Object.assign(prefs, patch);
  check(await db.from("prefs").update(patch).eq("user_id", me.id));
}

// ---------- Nytt ----------
async function renderNytt() {
  view.innerHTML = `<h1>Nytt</h1><p class="muted" id="lastcheck"></p><div id="feed" class="stack"><div class="empty"><span class="spinner"></span></div></div>`;
  db.from("public_config").select("value").eq("key", "last_check").maybeSingle().then(({ data: lc }) => {
    if (!lc?.value) return;
    const d = new Date(lc.value);
    const local = d.toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" });
    $("#lastcheck") && ($("#lastcheck").textContent = `Senast kollat ${fmtDate(local.slice(0, 10))} kl. ${local.slice(11, 16)}`);
  });
  const [{ data: events, error }, { data: stores }] = await Promise.all([
    db.from("events").select("id, kind, site_id, reason, created_at, read, products(*)")
      .eq("user_id", me.id).order("created_at", { ascending: false }).limit(150),
    db.from("user_stores").select("site_id, label").eq("user_id", me.id),
  ]);
  check({ error });
  const storeName = new Map((stores ?? []).map((s) => [s.site_id, s.label.split(",")[0]]));
  const feed = $("#feed");
  const list = events.filter((e) => e.products);
  if (!list.length) {
    const { count } = await db.from("watches").select("producer", { count: "exact", head: true }).eq("user_id", me.id);
    feed.innerHTML = `<div class="card empty"><p>Inget nytt än.</p>${count ? "" : `<p><a href="#bryggerier">Lägg till bryggerier</a></p>`}</div>`;
    return;
  }
  feed.innerHTML = list.map((e) => {
    const badge = e.kind === "in_store"
      ? `<span class="badge store">Nu på ${esc(storeName.get(e.site_id) || "din butik")}</span>`
      : e.kind === "recommendation"
      ? `<span class="badge tip">Tips${e.reason ? `: ${esc(e.reason)}` : ""}</span>`
      : `<span class="badge new">Nytt</span>`;
    return productCard(e.products, { badge, unread: !e.read });
  }).join("");
  if (list.some((e) => !e.read)) {
    setTimeout(async () => {
      await db.from("events").update({ read: true }).eq("user_id", me.id).eq("read", false);
      updateUnread();
    }, 1500);
  }
}

async function updateUnread() {
  if (!me) return;
  const { count } = await db.from("events").select("id", { count: "exact", head: true }).eq("user_id", me.id).eq("read", false);
  $("#unread").hidden = !count;
}

// ---------- Bryggerier ----------
async function renderBryggerier() {
  view.innerHTML = `
    <h1>Bryggerier</h1>
    <input id="q" class="input" type="search" placeholder="Sök bryggeri" autocomplete="off">
    <div id="hits" class="card" hidden></div>
    <h2>Bevakar</h2>
    <div id="mine" class="card"><span class="spinner"></span></div>`;

  const loadMine = async () => {
    const { data: rows } = await db.from("watches").select("producer").eq("user_id", me.id).order("producer");
    const mine = $("#mine");
    if (!rows?.length) { mine.innerHTML = `<p class="muted">Inga bryggerier.</p>`; return rows ?? []; }
    mine.innerHTML = rows.map((w) => `
      <div>
        <div class="list-item">
          <button class="icon-btn" data-show="${esc(w.producer)}" aria-label="Visa varor" aria-expanded="false">${ICON.chevron}</button>
          <div class="grow title">${esc(w.producer)}</div>
          <button class="icon-btn" data-del="${esc(w.producer)}" aria-label="Sluta bevaka ${esc(w.producer)}">${ICON.x}</button>
        </div>
        <div class="stack sub" data-list="${esc(w.producer)}" hidden></div>
      </div>`).join("");
    mine.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm(`Sluta bevaka ${b.dataset.del}?`)) return;
      check(await db.from("watches").delete().eq("user_id", me.id).eq("producer", b.dataset.del));
      loadMine();
    });
    mine.querySelectorAll("[data-show]").forEach((b) => b.onclick = async () => {
      const list = mine.querySelector(`[data-list="${CSS.escape(b.dataset.show)}"]`);
      list.hidden = !list.hidden;
      b.setAttribute("aria-expanded", String(!list.hidden));
      if (list.hidden || list.dataset.loaded) return;
      list.innerHTML = `<span class="spinner"></span>`;
      const name = b.dataset.show;
      let listed = true;
      try { listed = (await data("producers")).some(([n]) => n === name); } catch {}
      let query = db.from("products").select("*");
      query = listed ? query.eq("producer", name) : query.ilike("producer", `%${name.replace(/[%_\\]/g, "\\$&")}%`);
      const { data: items } = await query.order("launch_date", { ascending: false, nullsFirst: false }).limit(60);
      list.innerHTML = items?.length ? items.map((p) => productCard(p)).join("")
        : `<p class="muted">${listed ? "Varorna hämtas vid nästa koll." : "Inga varor just nu."}</p>`;
      list.dataset.loaded = "1";
    });
    return rows;
  };
  let mine = await loadMine();

  const hits = $("#hits");
  $("#q").oninput = debounce(async (e) => {
    const q = fold(e.target.value.trim());
    if (q.length < 2) { hits.hidden = true; return; }
    hits.hidden = false;
    let all;
    try { all = await data("producers"); } catch (err) { hits.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const res = all.filter(([n]) => fold(n).includes(q))
      .sort((a, b) => Number(fold(b[0]).startsWith(q)) - Number(fold(a[0]).startsWith(q)) || b[1] - a[1])
      .slice(0, 20);
    const watched = new Set(mine.map((w) => w.producer));
    const typed = e.target.value.trim().replace(/\s+/g, " ");
    const exact = res.some(([n]) => fold(n) === q) || mine.some((w) => fold(w.producer) === q);
    hits.innerHTML = (res.length ? res.map(([name, count]) => `
      <div class="list-item">
        <div class="grow"><div class="title">${esc(name)}</div><div class="muted">${count} ${count === 1 ? "vara" : "varor"}</div></div>
        ${watched.has(name) ? `<span class="muted">Bevakas</span>` : `<button class="btn small amber" data-add="${esc(name)}">Bevaka</button>`}
      </div>`).join("") : `<p class="muted">Inga träffar.</p>`)
      + (exact || q.length < 3 ? "" : `
      <div class="list-item">
        <div class="grow"></div>
        <button class="btn small ghost" data-add="${esc(typed)}">Bevaka ”${esc(typed)}” ändå</button>
      </div>`);
    hits.querySelectorAll("[data-add]").forEach((b) => b.onclick = async () => {
      check(await db.from("watches").upsert({ user_id: me.id, producer: b.dataset.add }));
      b.replaceWith(Object.assign(document.createElement("span"), { className: "muted", textContent: "Bevakas" }));
      mine = await loadMine();
    });
  });
}

// ---------- Butiker ----------
async function renderButiker() {
  await loadPrefs();
  view.innerHTML = `
    <h1>Butiker</h1>
    <div class="card">
      <label class="switch"><input type="checkbox" id="online" ${prefs.online ? "checked" : ""}><span>Webbutiken</span></label>
    </div>
    <h2>Mina butiker</h2>
    <div id="mystores" class="card"><span class="spinner"></span></div>
    <h2>Lägg till</h2>
    <input id="sq" class="input" type="search" placeholder="Sök ort eller adress" autocomplete="off">
    <div id="shits" class="card" hidden></div>`;
  $("#online").onchange = (e) => savePrefs({ online: e.target.checked });

  const loadMine = async () => {
    const { data: rows } = await db.from("user_stores").select("site_id, label").eq("user_id", me.id).order("label");
    const el = $("#mystores");
    el.innerHTML = rows?.length ? rows.map((s) => `
      <div class="list-item"><div class="grow title">${esc(s.label)}</div>
      <button class="icon-btn" data-del="${esc(s.site_id)}" aria-label="Ta bort ${esc(s.label)}">${ICON.x}</button></div>`).join("")
      : `<p class="muted">Inga butiker.</p>`;
    el.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
      check(await db.from("user_stores").delete().eq("user_id", me.id).eq("site_id", b.dataset.del));
      loadMine();
    });
    return rows ?? [];
  };
  let mine = await loadMine();

  const hits = $("#shits");
  const city = (c) => c ? c[0] + c.slice(1).toLowerCase() : "";
  const label = (s) => [s.alias, s.address, city(s.city)].filter(Boolean).join(", ");
  $("#sq").oninput = debounce(async (e) => {
    const q = fold(e.target.value.trim());
    if (q.length < 2) { hits.hidden = true; return; }
    hits.hidden = false;
    let all;
    try { all = await data("stores"); } catch (err) { hits.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const res = all.filter((s) => [s.alias, s.address, s.city, s.county].some((v) => v && fold(v).includes(q))).slice(0, 20);
    const chosen = new Set(mine.map((s) => s.site_id));
    hits.innerHTML = res.length ? res.map((s) => `
      <div class="list-item"><div class="grow"><div class="title">${esc(label(s))}</div><div class="muted">${esc(s.county || "")}</div></div>
      ${chosen.has(s.id) ? `<span class="muted">Vald</span>` : `<button class="btn small amber" data-add="${esc(s.id)}" data-label="${esc(label(s))}">Välj</button>`}</div>`).join("")
      : `<p class="muted">Inga träffar.</p>`;
    hits.querySelectorAll("[data-add]").forEach((b) => b.onclick = async () => {
      check(await db.from("user_stores").upsert({ user_id: me.id, site_id: b.dataset.add, label: b.dataset.label }));
      b.replaceWith(Object.assign(document.createElement("span"), { className: "muted", textContent: "Vald" }));
      mine = await loadMine();
    });
  });
}

// ---------- Smak ----------
const LIKE_SUGGESTIONS = ["spontanjäst", "lambic", "gueuze", "vildjäst", "brett", "fatlagrad"];
const AVOID_SUGGESTIONS = ["smoothie", "pastry", "laktos", "milkshake", "glass", "vanilj"];

async function renderSmak() {
  await loadPrefs();
  view.innerHTML = `
    <h1>Smak</h1>
    <div class="card"><label class="switch"><input type="checkbox" id="recs" ${prefs.recs ? "checked" : ""}><span>Tips</span></label></div>
    <h2>Stilar</h2>
    <div id="cats" class="card"><span class="spinner"></span></div>
    <h2>Gillar</h2>
    <div class="card stack">
      <div class="chips" id="likes"></div>
      <form class="row" id="likeform"><input class="input grow" name="w" placeholder="Ord"><button class="btn small">Lägg till</button></form>
      <div class="chips" id="likesugg"></div>
    </div>
    <h2>Slipper</h2>
    <div class="card stack">
      <div class="chips" id="avoids"></div>
      <form class="row" id="avoidform"><input class="input grow" name="w" placeholder="Ord"><button class="btn small">Lägg till</button></form>
      <div class="chips" id="avoidsugg"></div>
    </div>
    <h2>Max sötma</h2>
    <div class="card">
      <input type="range" id="sweet" min="0" max="13" step="1" value="${prefs.max_sweetness ?? 13}" aria-label="Max sötma">
      <div class="muted" id="sweetlabel"></div>
    </div>`;

  $("#recs").onchange = (e) => savePrefs({ recs: e.target.checked });

  const words = (key, el, suggEl, sugg, cls) => {
    const draw = () => {
      $(el).innerHTML = prefs[key].length
        ? prefs[key].map((w) => `<button class="chip on ${cls}" data-w="${esc(w)}" aria-label="Ta bort ${esc(w)}">${esc(w)}<span class="x">${ICON.xs}</span></button>`).join("")
        : `<span class="muted">Inga ord.</span>`;
      $(el).querySelectorAll("[data-w]").forEach((b) => b.onclick = () => { savePrefs({ [key]: prefs[key].filter((x) => x !== b.dataset.w) }); draw(); });
      const left = sugg.filter((s) => !prefs[key].includes(s));
      $(suggEl).innerHTML = left.map((s) => `<button class="chip dashed" data-s="${esc(s)}">+ ${esc(s)}</button>`).join("");
      $(suggEl).querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { savePrefs({ [key]: [...prefs[key], b.dataset.s] }); draw(); });
    };
    draw();
    return (w) => { w = w.trim().toLowerCase(); if (w && !prefs[key].includes(w)) { savePrefs({ [key]: [...prefs[key], w] }); draw(); } };
  };
  const addLike = words("like_words", "#likes", "#likesugg", LIKE_SUGGESTIONS, "");
  const addAvoid = words("avoid_words", "#avoids", "#avoidsugg", AVOID_SUGGESTIONS, "avoid");
  $("#likeform").onsubmit = (e) => { e.preventDefault(); addLike(e.target.w.value); e.target.reset(); };
  $("#avoidform").onsubmit = (e) => { e.preventDefault(); addAvoid(e.target.w.value); e.target.reset(); };

  const sweet = $("#sweet");
  const sweetText = () => { const v = +sweet.value; $("#sweetlabel").textContent = v >= 13 ? "Ingen gräns" : `${v} av 12`; };
  sweetText();
  sweet.oninput = sweetText;
  sweet.onchange = () => savePrefs({ max_sweetness: +sweet.value >= 13 ? null : +sweet.value });

  try {
    const cats = await data("categories");
    const sel = new Set(prefs.rec_categories);
    const el = $("#cats");
    el.innerHTML = cats.map((c) => {
      const n = c.cat3.filter((x) => sel.has(x)).length + (sel.has(c.cat2) ? 1 : 0);
      return `<details class="group" ${n ? "open" : ""}><summary>${esc(c.cat2)}${n ? ` <span class="muted">${n}</span>` : ""}</summary>
        <div class="chips">
          <button class="chip ${sel.has(c.cat2) ? "on" : ""}" data-c="${esc(c.cat2)}">Alla</button>
          ${c.cat3.map((x) => `<button class="chip ${sel.has(x) ? "on" : ""}" data-c="${esc(x)}">${esc(x)}</button>`).join("")}
        </div></details>`;
    }).join("");
    el.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => {
      const c = b.dataset.c;
      const on = !prefs.rec_categories.includes(c);
      savePrefs({ rec_categories: on ? [...prefs.rec_categories, c] : prefs.rec_categories.filter((x) => x !== c) });
      b.classList.toggle("on", on);
    });
  } catch (e) {
    $("#cats").innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}

// ---------- Jag ----------
function b64ToUint8(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function currentSub() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function subscribe() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast("Notiser är blockerade i webbläsaren"); return false; }
  const { data: cfg } = await db.from("public_config").select("value").eq("key", "vapid_public").maybeSingle();
  if (!cfg?.value) { toast("Notiser fungerar efter första kollen"); return false; }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(cfg.value) });
  const j = sub.toJSON();
  check(await db.from("push_subs").upsert({ endpoint: j.endpoint, user_id: me.id, p256dh: j.keys.p256dh, auth: j.keys.auth }));
  return true;
}
async function unsubscribe() {
  const sub = await currentSub();
  if (!sub) return;
  await db.from("push_subs").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}

async function renderJag() {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const sub = supported ? await currentSub() : null;
  view.innerHTML = `
    <h1>${esc(me.name)}</h1>
    <div class="card stack">
      ${supported ? `
        <label class="switch"><input type="checkbox" id="push" ${sub ? "checked" : ""}><span>Notiser på den här enheten</span></label>
        <button class="btn ghost small" id="testpush" ${sub ? "" : "hidden"}>Testnotis</button>`
      : `<p class="muted">Notiser kräver Chrome.</p>`}
    </div>
    <h2>Byt person</h2>
    <div class="card"><button class="btn ghost" id="switch">Byt person</button></div>
    <p class="muted version">Skummaren ${APP_VERSION}</p>`;

  if (supported) {
    $("#push").onchange = async (e) => {
      e.target.disabled = true;
      try {
        if (e.target.checked) e.target.checked = await subscribe();
        else await unsubscribe();
      } catch (err) { console.error(err); e.target.checked = !!(await currentSub()); toast("Kunde inte ändra notiser"); }
      e.target.disabled = false;
      $("#testpush").hidden = !e.target.checked;
    };
    $("#testpush").onclick = async () => {
      const reg = await navigator.serviceWorker.ready;
      reg.showNotification("Nytt från Åre Bryggcompagni", { body: "Testnotis · 169 kr", icon: "icons/icon-192.png", badge: "icons/badge-96.png" });
    };
  }
  $("#switch").onclick = async () => {
    // Notiser på enheten hör till den förra personen.
    try { await unsubscribe(); } catch {}
    localStorage.removeItem(LS + "user");
    me = null; prefs = null;
    route();
  };
}

// ---------- Ikoner ----------
const svg = (d, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  x: svg(`<path d="M6 6l12 12M18 6L6 18"/>`, 20),
  xs: svg(`<path d="M6 6l12 12M18 6L6 18"/>`, 14),
  chevron: svg(`<path d="M9 6l6 6-6 6"/>`, 20),
  nytt: svg(`<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>`),
  bryggerier: svg(`<path d="M7 8h9v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M16 11h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2"/><path d="M7 8a2.5 2.5 0 0 1 2-4 3 3 0 0 1 5 0 2.5 2.5 0 0 1 2 4"/>`),
  butiker: svg(`<path d="M3 10l9-6 9 6"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>`),
  smak: svg(`<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>`),
  jag: svg(`<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>`),
};
document.querySelectorAll(".tabs a").forEach((a) => a.querySelector(".ico").innerHTML = ICON[a.dataset.tab]);

// ---------- Navigering ----------
const ROUTES = { nytt: renderNytt, bryggerier: renderBryggerier, butiker: renderButiker, smak: renderSmak, jag: renderJag };
async function route() {
  if (!me) return renderWho();
  $("#tabs").hidden = false;
  const who = $("#who");
  who.hidden = false;
  who.textContent = me.name;
  who.onclick = () => (location.hash = "#jag");
  const tab = ROUTES[location.hash.slice(1)] ? location.hash.slice(1) : "nytt";
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
  window.scrollTo(0, 0);
  try { await ROUTES[tab](); } catch (e) { console.error(e); }
  if (tab !== "nytt") updateUnread();
}
window.addEventListener("hashchange", route);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");

(async () => {
  if (me) {
    const { data: row, error } = await db.from("users").select("id, name").eq("id", me.id).maybeSingle();
    if (error) console.error(error);
    else if (!row) { localStorage.removeItem(LS + "user"); me = null; }
    else if (row.name !== me.name) { me = row; localStorage.setItem(LS + "user", JSON.stringify(me)); }
  }
  route();
})();
