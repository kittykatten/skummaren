// Skummaren: körs av GitHub Actions var tredje timme.
// 1. Uppdaterar listorna över bryggerier, butiker och ölstilar (docs/data/*.json) en gång per dygn.
// 2. Letar nyheter hos Systembolaget för alla bevakningar, sparar händelser och skickar notiser.
import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "docs", "data");
const SITE = "https://www.systembolaget.se";
const API = "https://api-extern.systembolaget.se/sb-api-ecommerce";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CATS = ["Öl", "Cider & blanddrycker"];
const REC_PAGES = 3; // 90 senaste lanseringarna per kategori

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Systembolaget ----------
let sbKey = null;
async function scrapeKey() {
  const html = await (await fetch(SITE + "/", { headers: { "User-Agent": UA } })).text();
  const scripts = [...html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]);
  for (const src of scripts) {
    const js = await (await fetch(SITE + src, { headers: { "User-Agent": UA } })).text();
    const m = js.match(/NEXT_PUBLIC_API_KEY_APIM:"([0-9a-f]{20,})"/);
    if (m) return m[1];
  }
  throw new Error("Hittade ingen API-nyckel på systembolaget.se");
}
async function getKey(refresh) {
  if (sbKey && !refresh) return sbKey;
  if (!refresh) {
    const { data } = await db.from("app_state").select("value").eq("key", "sb_key").maybeSingle();
    if (data?.value) return (sbKey = data.value);
  }
  sbKey = await scrapeKey();
  await db.from("app_state").upsert({ key: "sb_key", value: sbKey, updated_at: new Date().toISOString() });
  return sbKey;
}
async function sbGet(path, params = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      headers: { "Ocp-Apim-Subscription-Key": await getKey(attempt > 0), "User-Agent": UA, Origin: SITE, Referer: SITE + "/" },
    });
    if (res.status === 401 || res.status === 403) continue; // nyckeln bytt
    if (res.status === 429 || res.status >= 500) { await sleep(2000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`Systembolaget svarade ${res.status} på ${url}`);
    await sleep(150); // var snäll mot Systembolaget
    return res.json();
  }
  throw new Error(`Systembolaget svarar inte på ${url}`);
}
const search = (params) => sbGet("/v2/productsearch/search", params);
async function searchAll(params, maxPages = 20) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await search({ ...params, page, size: 30 });
    out.push(...(r.products ?? []));
    if (!r.metadata?.nextPage || r.metadata.nextPage < 0) break;
  }
  return out;
}
function filterOptions(r, name) {
  const walk = (f) => {
    if (!f) return null;
    if (f.name === name) return f;
    for (const o of f.options ?? []) { const hit = walk(o.filter); if (hit) return hit; }
    return null;
  };
  for (const g of r.filterGroups ?? []) for (const f of g.filters ?? []) { const hit = walk(f); if (hit) return hit.options ?? []; }
  return [];
}
function productRow(p) {
  const img = p.images?.[0]?.imageUrl;
  return {
    id: p.productId,
    number: p.productNumber,
    producer: p.producerName,
    name: p.productNameBold,
    name_thin: p.productNameThin,
    cat1: p.categoryLevel1, cat2: p.categoryLevel2, cat3: p.categoryLevel3,
    price: p.price,
    volume_ml: p.volume ? Math.round(p.volume) : null,
    abv: p.alcoholPercentage,
    launch_date: p.productLaunchDate ? p.productLaunchDate.slice(0, 10) : null,
    taste: [p.taste, p.usage].filter(Boolean).join(" ") || null,
    sweetness: p.tasteClockSweetness,
    image: img ? img + "_200.webp" : null,
    last_seen: new Date().toISOString(),
  };
}

// ---------- 1. Listor till appen ----------
async function readJson(file) {
  try { return JSON.parse(await readFile(join(DATA, file), "utf8")); } catch { return null; }
}
async function writeJson(file, value) {
  await mkdir(DATA, { recursive: true });
  await writeFile(join(DATA, file), JSON.stringify(value, null, 0) + "\n");
}

async function updateLists() {
  // Datumet sparas i databasen, så att filerna bara committas när innehållet faktiskt ändras.
  const todayStr = new Date().toISOString().slice(0, 10);
  const { data: last } = await db.from("app_state").select("value").eq("key", "lists_date").maybeSingle();
  const haveFiles = (await readJson("producers.json")) && (await readJson("stores.json")) && (await readJson("categories.json"));
  if (last?.value === todayStr && haveFiles && !process.env.FORCE_LISTS) return false;

  // Bryggerier: Systembolaget visar högst 500 per filter, så vi delar upp per stil vid behov.
  const producers = new Map();
  const collect = (opts) => opts.forEach((o) => producers.set(o.value, (producers.get(o.value) ?? 0) + o.count));
  const categories = [];
  for (const cat1 of CATS) {
    const top = await search({ categoryLevel1: cat1, page: 1, size: 1 });
    for (const c2 of filterOptions(top, "CategoryLevel2")) {
      const r2 = await search({ categoryLevel1: cat1, categoryLevel2: c2.value, page: 1, size: 1 });
      const cat3 = filterOptions(r2, "CategoryLevel3").map((o) => o.value);
      if (cat1 === "Öl") categories.push({ cat2: c2.value, cat3 });
      const p2 = filterOptions(r2, "ProducerName");
      if (p2.length < 500) { collect(p2); continue; }
      for (const c3 of cat3) {
        const r3 = await search({ categoryLevel1: cat1, categoryLevel2: c2.value, categoryLevel3: c3, page: 1, size: 1 });
        const p3 = filterOptions(r3, "ProducerName");
        if (p3.length < 500) { collect(p3); continue; }
        // Sista utvägen: gå igenom varorna
        for (const p of await searchAll({ categoryLevel1: cat1, categoryLevel2: c2.value, categoryLevel3: c3 }, 60)) {
          if (p.producerName) producers.set(p.producerName, (producers.get(p.producerName) ?? 0) + 1);
        }
      }
    }
  }
  const producerList = [...producers].map(([n, c]) => [n, c]).sort((a, b) => a[0].localeCompare(b[0], "sv"));

  const stores = (await sbGet("/v1/site/stores"))
    .filter((s) => s.isActive)
    .map((s) => ({ id: s.siteId, alias: s.alias, address: s.address, city: s.city, county: s.county }))
    .sort((a, b) => (a.city ?? "").localeCompare(b.city ?? "", "sv") || (a.address ?? "").localeCompare(b.address ?? "", "sv"));

  await writeJson("producers.json", producerList);
  await writeJson("stores.json", stores);
  await writeJson("categories.json", categories);
  await db.from("app_state").upsert({ key: "lists_date", value: todayStr, updated_at: new Date().toISOString() });
  console.log(`Listor: ${producerList.length} bryggerier, ${stores.length} butiker, ${categories.length} ölstilar`);
  return true;
}

// ---------- 2. Nyheter ----------
const norm = (s) => s.toLowerCase().normalize("NFKC");
const DAY = 24 * 3600 * 1000;
const RECENT_DAYS = 30;
const todayIso = () => new Date().toISOString().slice(0, 10);
// "Varan har utgått" på sajten = helt slut i lager efter lansering (eller avregistrerad).
// Kommande varor kan vara slut i lager innan de släpps, så de räknas inte som utgångna.
const isGone = (p) => p.isDiscontinued || (p.isCompletelyOutOfStock && (p.productLaunchDate ?? "").slice(0, 10) <= todayIso());
const isRecent = (launch) => !launch || launch >= new Date(Date.now() - RECENT_DAYS * DAY).toISOString().slice(0, 10);
const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
function matchTaste(row, p) {
  const text = norm([row.name, row.name_thin, row.cat1, row.cat2, row.cat3, row.taste].filter(Boolean).join(" "));
  if (p.avoid_words.some((w) => w.trim() && text.includes(norm(w.trim())))) return null;
  if (p.max_sweetness != null && row.sweetness != null && row.sweetness > p.max_sweetness) return null;
  const cat = p.rec_categories.find((c) => c === row.cat3 || c === row.cat2);
  if (cat) return cat;
  const word = p.like_words.find((w) => w.trim() && text.includes(norm(w.trim())));
  return word ? word.trim() : null;
}

async function checkNews() {
  const log = {};
  const [{ data: watches }, { data: stores }, { data: prefsRows }, { data: seededRows }] = await Promise.all([
    db.from("watches").select("user_id, producer"),
    db.from("user_stores").select("user_id, site_id, label"),
    db.from("prefs").select("*"),
    db.from("seeded").select("key"),
  ]);
  const seeded = new Set((seededRows ?? []).map((r) => r.key));
  const newlySeeded = [];
  const prefs = new Map((prefsRows ?? []).map((p) => [p.user_id, p]));
  const producers = [...new Set((watches ?? []).map((w) => w.producer))];
  const siteIds = [...new Set((stores ?? []).map((s) => s.site_id))];

  // Bevakningar på namn som inte finns i bryggerilistan (t.ex. inget i sortimentet just nu)
  // matchas löst: varans bryggeri ska innehålla det bevakade namnet.
  const listed = new Set(((await readJson("producers.json")) ?? []).map(([n]) => n));
  const loose = new Set(producers.filter((p) => !listed.has(p)));
  const watchMatches = (name, watch) => name === watch || (loose.has(watch) && fold(name).includes(fold(watch)));
  const watchersFor = (name) => [...new Set((watches ?? []).filter((w) => watchMatches(name, w.producer)).map((w) => w.user_id))];

  // id -> { row, loud } – "tyst" om varan bara hittats vid en första genomsökning
  const found = new Map();
  const gone = new Set(); // utgångna: tas bort ur databasen (och därmed ur Nytt)
  const add = (p, loud) => {
    if (isGone(p)) { gone.add(p.productId); return; }
    const f = found.get(p.productId);
    if (f) f.loud ||= loud;
    else found.set(p.productId, { row: productRow(p), loud });
  };

  for (const producer of producers) {
    const key = "producer:" + producer;
    const items = await searchAll({ producerName: producer });
    if (loose.has(producer)) {
      items.push(...(await searchAll({ textQuery: producer }, 3)).filter((p) => p.producerName && watchMatches(p.producerName, producer)));
    }
    items.forEach((p) => add(p, seeded.has(key)));
    if (!seeded.has(key)) newlySeeded.push(key);
  }

  const recUsers = [...prefs.values()].filter((p) => p.recs && (p.rec_categories.length || p.like_words.length));
  if (recUsers.length) {
    for (const cat of CATS) {
      for (let page = 1; page <= REC_PAGES; page++) {
        const r = await search({ categoryLevel1: cat, sortBy: "ProductLaunchDate", sortDirection: "Descending", page, size: 30 });
        (r.products ?? []).forEach((p) => add(p, seeded.has("recs")));
      }
    }
    if (!seeded.has("recs")) newlySeeded.push("recs");
  }

  const ids = [...found.keys()];
  const known = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("products").select("id").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    (data ?? []).forEach((r) => known.add(r.id));
  }
  const rows = [...found.values()].map((f) => f.row);
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from("products").upsert(rows.slice(i, i + 200), { onConflict: "id" });
    if (error) throw error;
  }
  // Ny = okänd sedan tidigare OCH släppt nyligen eller på väg. Gamla varor som en koll
  // råkat missa ska aldrig dyka upp som nyheter.
  const fresh = [...found.values()]
    .filter((f) => !known.has(f.row.id) && f.loud && isRecent(f.row.launch_date))
    .map((f) => f.row);
  log.produkter = found.size;
  log.nya = fresh.map((r) => `${r.producer}: ${r.name_thin ?? r.name}`);

  // Städning: utgångna varor bort (händelser och butikslager följer med),
  // liksom nyheter/tips om varor som släpptes långt innan de upptäcktes.
  const goneIds = [...gone];
  let removed = 0;
  for (let i = 0; i < goneIds.length; i += 200) {
    const { data, error } = await db.from("products").delete().in("id", goneIds.slice(i, i + 200)).select("id");
    if (error) throw error;
    removed += data?.length ?? 0;
  }
  log.utgangna_borttagna = removed;
  const { data: oldEvents, error: evErr } = await db.from("events")
    .select("id, created_at, products(launch_date)").in("kind", ["new_product", "recommendation"]);
  if (evErr) throw evErr;
  const stale = (oldEvents ?? []).filter((e) => e.products?.launch_date &&
    e.products.launch_date < new Date(Date.parse(e.created_at) - RECENT_DAYS * DAY).toISOString().slice(0, 10)).map((e) => e.id);
  if (stale.length) {
    const { error } = await db.from("events").delete().in("id", stale);
    if (error) throw error;
  }
  log.gamla_nyheter_borttagna = stale.length;

  const events = [];

  for (const row of fresh) {
    const watchers = row.producer ? watchersFor(row.producer) : [];
    for (const uid of watchers) {
      if (prefs.get(uid)?.online ?? true) events.push({ user_id: uid, kind: "new_product", product_id: row.id, site_id: "" });
    }
    for (const p of recUsers) {
      if (watchers.includes(p.user_id)) continue;
      const why = matchTaste(row, p);
      if (why) events.push({ user_id: p.user_id, kind: "recommendation", product_id: row.id, site_id: "", reason: why });
    }
  }

  for (const site of siteIds) {
    const usersHere = (stores ?? []).filter((s) => s.site_id === site).map((s) => s.user_id);
    const watchesHere = [...new Set((watches ?? []).filter((w) => usersHere.includes(w.user_id)).map((w) => w.producer))];
    for (const watch of watchesHere) {
      const key = `store:${site}:${watch}`;
      // Lösa bevakningar söks på de bryggerinamn som faktiskt hittats ovan
      const names = loose.has(watch)
        ? [...new Set([...found.values()].map((f) => f.row.producer).filter((n) => n && watchMatches(n, watch)))]
        : [watch];
      const items = [];
      for (const name of names) {
        items.push(...(await searchAll({ producerName: name, storeId: site, isInStoreAssortmentSearch: "true" }, 5)).filter((p) => !isGone(p)));
      }
      const { data: before } = await db.from("store_stock").select("product_id").eq("site_id", site)
        .in("product_id", items.map((p) => p.productId));
      const had = new Set((before ?? []).map((r) => r.product_id));
      const missing = items.filter((p) => !found.has(p.productId)).map(productRow);
      if (missing.length) await db.from("products").upsert(missing, { onConflict: "id" });
      if (items.length) {
        const now = new Date().toISOString();
        await db.from("store_stock").upsert(items.map((p) => ({ site_id: site, product_id: p.productId, last_seen: now })), { onConflict: "site_id,product_id" });
      }
      if (seeded.has(key)) {
        for (const p of items.filter((p) => !had.has(p.productId))) {
          for (const uid of usersHere) {
            if ((watches ?? []).some((w) => w.user_id === uid && w.producer === watch)) events.push({ user_id: uid, kind: "in_store", product_id: p.productId, site_id: site });
          }
        }
      } else newlySeeded.push(key);
    }
  }

  if (newlySeeded.length) await db.from("seeded").upsert(newlySeeded.map((key) => ({ key })));
  log.forsta_genomsokning = newlySeeded;

  let inserted = [];
  if (events.length) {
    const { data, error } = await db.from("events")
      .upsert(events, { onConflict: "user_id,kind,product_id,site_id", ignoreDuplicates: true })
      .select("user_id, kind, product_id, site_id");
    if (error) throw error;
    inserted = data ?? [];
  }
  log.handelser = inserted.length;
  log.notiser = await notify(inserted, stores ?? []);
  return log;
}

// ---------- Notiser ----------
const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const fmtDate = (d) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const fmtPrice = (p) => `${Number(p).toLocaleString("sv-SE", { minimumFractionDigits: Number(p) % 1 ? 2 : 0 })} kr`;

async function setupPush() {
  let { data } = await db.from("app_state").select("value").eq("key", "vapid").maybeSingle();
  let keys = data?.value ? JSON.parse(data.value) : null;
  if (!keys) {
    keys = webpush.generateVAPIDKeys();
    await db.from("app_state").upsert({ key: "vapid", value: JSON.stringify(keys) });
  }
  await db.from("public_config").upsert({ key: "vapid_public", value: keys.publicKey });
  webpush.setVapidDetails("https://kittykatten.github.io/skummaren/", keys.publicKey, keys.privateKey);
}

async function notify(evts, stores) {
  if (!evts.length) return 0;
  const byUser = new Map();
  for (const e of evts) byUser.set(e.user_id, [...(byUser.get(e.user_id) ?? []), e]);
  const { data: prods } = await db.from("products").select("id, producer, name, name_thin, price, launch_date")
    .in("id", [...new Set(evts.map((e) => e.product_id))]);
  const pmap = new Map((prods ?? []).map((p) => [p.id, p]));
  const today = new Date().toISOString().slice(0, 10);

  let sent = 0;
  for (const [uid, list] of byUser) {
    const { data: subs } = await db.from("push_subs").select("*").eq("user_id", uid);
    if (!subs?.length) continue;
    const storeName = (site) => stores.find((s) => s.user_id === uid && s.site_id === site)?.label?.split(",")[0] ?? "din butik";
    const line = (e) => {
      const p = pmap.get(e.product_id);
      const name = p?.name_thin ? `${p.producer}: ${p.name_thin}` : p?.name ?? "Okänd vara";
      if (e.kind === "in_store") return `${name}, nu på ${storeName(e.site_id)}`;
      const soon = p?.launch_date && p.launch_date > today ? `, släpps ${fmtDate(p.launch_date)}` : "";
      return (e.kind === "recommendation" ? "Tips: " : "") + name + soon;
    };
    let title, body;
    if (list.length === 1) {
      const e = list[0];
      const p = pmap.get(e.product_id);
      title = e.kind === "recommendation" ? "Tips" : e.kind === "in_store" ? `Nu på ${storeName(e.site_id)}` : `Nytt från ${p?.producer ?? "ett bryggeri"}`;
      const soon = p?.launch_date && p.launch_date > today ? ` · släpps ${fmtDate(p.launch_date)}` : "";
      body = `${e.kind === "new_product" ? p?.name_thin ?? p?.name : `${p?.producer}: ${p?.name_thin ?? p?.name}`}${p?.price ? ` · ${fmtPrice(p.price)}` : ""}${e.kind === "in_store" ? "" : soon}`;
    } else {
      title = `${list.length} nyheter`;
      body = list.slice(0, 5).map(line).join("\n") + (list.length > 5 ? `\n+ ${list.length - 5} till` : "");
    }
    const payload = JSON.stringify({ title, body, url: "./#nytt" });
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600 });
        sent++;
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
        else console.error("Notis misslyckades", err.statusCode, err.body);
      }
    }
  }
  return sent;
}

// ---------- Kör ----------
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("SUPABASE_URL och SUPABASE_SERVICE_ROLE_KEY måste finnas (GitHub: Settings → Secrets → Actions).");
  process.exit(1);
}
await setupPush();
try { await updateLists(); } catch (e) { console.error("Listorna kunde inte uppdateras:", e.message); }
const log = await checkNews();
await db.from("public_config").upsert({ key: "last_check", value: new Date().toISOString(), updated_at: new Date().toISOString() });
console.log(JSON.stringify(log, null, 2));
