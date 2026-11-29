import { assets } from "./assets.js";

const types = new Set(["tarefa","evento","linkedin","instagram","tiktok"]);
const statuses = new Set(["A fazer","Em produção","Em aprovação","Programado","Concluído"]);
const headers = {"Cache-Control":"private, no-store"};
const INSTAGRAM_ACCOUNT_ID = "17841450828516389";
const INSTAGRAM_SEED_AT = "2026-11-29T03:22:42.000Z";
const INSTAGRAM_SEED = [
  ["2026-10-30",154],["2026-10-31",415],["2026-11-01",80],["2026-11-02",5],["2026-11-03",7],
  ["2026-11-04",1],["2026-11-05",3],["2026-11-06",18],["2026-11-07",137],["2026-11-08",19],
  ["2026-11-09",35],["2026-11-10",13],["2026-11-11",16],["2026-11-12",133],["2026-11-13",23],
  ["2026-11-14",7],["2026-11-15",5],["2026-11-16",5],["2026-11-17",7],["2026-11-18",4],
  ["2026-11-19",2],["2026-11-20",22],["2026-11-21",6],["2026-11-22",4],["2026-11-23",28],
  ["2026-11-24",16],["2026-11-25",324],["2026-11-26",254],["2026-11-27",696],["2026-11-28",61]
];
const json = (body, status = 200) => Response.json(body, {status, headers});
const validId = id => typeof id === "string" && /^[a-zA-Z0-9.-]{1,100}$/.test(id);

async function ensureInstagramTables(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS instagram_daily_views (
      date TEXT PRIMARY KEY NOT NULL,
      views INTEGER NOT NULL CHECK (views >= 0),
      updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS instagram_sync_state (
      name TEXT PRIMARY KEY NOT NULL,
      last_attempt_at TEXT,
      last_success_at TEXT,
      last_error INTEGER NOT NULL DEFAULT 0
    )`)
  ]);
  const count = await db.prepare("SELECT COUNT(*) AS count FROM instagram_daily_views").first();
  if (!count?.count) {
    await db.batch(INSTAGRAM_SEED.map(([date,views]) => db.prepare(
      "INSERT OR IGNORE INTO instagram_daily_views (date,views,updated_at) VALUES (?,?,?)"
    ).bind(date,views,INSTAGRAM_SEED_AT)));
  }
}

async function syncInstagramViews(db, apiKey) {
  const now = new Date();
  const timestamp = now.toISOString();
  const retryAfter = new Date(now.getTime()-30*60*1000).toISOString();
  const claim = await db.prepare(`INSERT INTO instagram_sync_state
    (name,last_attempt_at,last_success_at,last_error) VALUES ('daily_views',?,NULL,0)
    ON CONFLICT(name) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,last_error=0
    WHERE instagram_sync_state.last_attempt_at IS NULL OR instagram_sync_state.last_attempt_at < ?`
  ).bind(timestamp,retryAfter).run();
  if (!claim.meta?.changes) return false;
  try {
    const url = new URL("https://connectors.windsor.ai/instagram");
    url.searchParams.set("fields","date,views");
    url.searchParams.set("date_preset","last_30d");
    url.searchParams.set("select_accounts",INSTAGRAM_ACCOUNT_ID);
    url.searchParams.set("api_key",apiKey);
    const response = await fetch(url,{signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error("Windsor request failed");
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Windsor response was invalid");
    const daily = new Map();
    for (const row of rows) {
      if (!row || typeof row.date !== "string" || row.views === null || row.views === undefined || row.views === "") continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
      const day = new Date(row.date+"T12:00:00Z");
      const views = Number(row.views);
      if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== row.date || !Number.isFinite(views) || views < 0) continue;
      daily.set(row.date,(daily.get(row.date) || 0)+Math.round(views));
    }
    if (!daily.size) throw new Error("Windsor response contained no daily views");
    await db.batch([...daily].map(([date,views]) => db.prepare(`INSERT INTO instagram_daily_views
      (date,views,updated_at) VALUES (?,?,?) ON CONFLICT(date) DO UPDATE SET
      views=excluded.views,updated_at=excluded.updated_at`).bind(date,views,timestamp)));
    await db.prepare("UPDATE instagram_sync_state SET last_success_at=?,last_error=0 WHERE name='daily_views'").bind(timestamp).run();
    return true;
  } catch {
    await db.prepare("UPDATE instagram_sync_state SET last_error=1 WHERE name='daily_views'").run();
    console.warn("Instagram views could not be synchronized.");
    return false;
  }
}

async function instagramInsights(db, env, context) {
  await ensureInstagramTables(db);
  let rows = (await db.prepare("SELECT date,views,updated_at FROM instagram_daily_views ORDER BY date").all()).results;
  let state = await db.prepare("SELECT last_attempt_at,last_success_at,last_error FROM instagram_sync_state WHERE name='daily_views'").first();
  const configured = Boolean(env.WINDSOR_API_KEY);
  const now = Date.now();
  const lastSuccess = Date.parse(state?.last_success_at || "") || 0;
  const lastAttempt = Date.parse(state?.last_attempt_at || "") || 0;
  const retryWindow = state?.last_error ? 24*60*60*1000 : 30*60*1000;
  const due = configured && now-lastSuccess >= 24*60*60*1000 && now-lastAttempt >= retryWindow;
  if (due && rows.length && context?.waitUntil) {
    context.waitUntil(syncInstagramViews(db,env.WINDSOR_API_KEY));
  } else if (due) {
    await syncInstagramViews(db,env.WINDSOR_API_KEY);
  }
  if (due) {
    rows = (await db.prepare("SELECT date,views,updated_at FROM instagram_daily_views ORDER BY date").all()).results;
    state = await db.prepare("SELECT last_attempt_at,last_success_at,last_error FROM instagram_sync_state WHERE name='daily_views'").first();
  }
  const attemptAt = Date.parse(state?.last_attempt_at || "") || 0;
  const successAt = Date.parse(state?.last_success_at || "") || 0;
  const syncing = configured && !state?.last_error && ((due && rows.length > 0 && Boolean(context?.waitUntil)) || (attemptAt > successAt && now-attemptAt < 5*60*1000));
  const updatedAt = state?.last_success_at || rows.at(-1)?.updated_at || null;
  return json({data:rows.map(({date,views}) => ({date,views})),configured,syncing,error:Boolean(state?.last_error),updatedAt});
}

function normalize(item) {
  if (!item || !validId(item.id) || !types.has(item.type) || !statuses.has(item.status)) return null;
  if (typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return null;
  const date = new Date(item.date + "T12:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0,10) !== item.date) return null;
  if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 120) return null;
  if (item.time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.time)) return null;
  if (item.link && !/^https?:\/\//i.test(item.link)) return null;
  const record = {id:item.id, type:item.type, date:item.date, title:item.title.trim(), status:item.status};
  for (const [key,limit] of [["time",5],["owner",100],["notes",5000],["link",2048],["completedAt",40],["previousStatus",40]]) {
    if (item[key] === undefined) continue;
    if (typeof item[key] !== "string" || item[key].length > limit) return null;
    record[key] = item[key];
  }
  return record;
}
async function api(request, env, url, context) {
  const db = env.DB;
  const canEdit = Boolean(env.AGENDA_EDITOR_EMAIL && request.headers.get("oai-authenticated-user-email")?.toLowerCase() === env.AGENDA_EDITOR_EMAIL.toLowerCase());
  if (url.pathname === "/api/items/session" && request.method === "GET") return json({canEdit});
  if (!db) return json({error:"Banco da agenda indisponível."},503);
  if (url.pathname === "/api/instagram-insights" && request.method === "GET") return instagramInsights(db,env,context);
  if (url.pathname === "/api/items" && request.method === "GET") {
    const {results} = await db.prepare("SELECT data FROM agenda_items WHERE deleted = 0 ORDER BY id").all();
    return json(results.map(row => {
      const {notes, link, ...summary} = JSON.parse(row.data);
      return canEdit ? {...summary,notes,link} : summary;
    }));
  }
  if (!canEdit) return json({error:"A edição está disponível para a conta responsável pela agenda."},403);
  if (request.headers.get("Origin") !== url.origin) return json({error:"Origem inválida."},403);
  if (url.pathname === "/api/items/import" && request.method === "POST") {
    const input = await request.json().catch(() => null);
    if (!Array.isArray(input) || !input.length || input.length > 50) return json({error:"Lote inválido."},400);
    const records = input.map(normalize);
    if (records.some(record => !record)) return json({error:"Há um registro local inválido no lote."},400);
    await db.batch(records.map(record => db.prepare(
      "INSERT INTO agenda_items (id,data) VALUES (?,?) ON CONFLICT(id) DO NOTHING"
    ).bind(record.id,JSON.stringify(record))));
    return json({ok:true});
  }
  const id = url.pathname.split("/")[3];
  if (!id || url.pathname !== "/api/items/" + id || !validId(id)) return json({error:"Registro inválido."},404);
  if (request.method === "PUT") {
    const record = normalize(await request.json().catch(() => null));
    if (!record || record.id !== id) return json({error:"Confira os dados do registro."},400);
    const result = await db.prepare(
      "INSERT INTO agenda_items (id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE deleted=0"
    ).bind(id,JSON.stringify(record)).run();
    if (!result.meta.changes) return json({error:"Esse item já foi excluído."},409);
    return json(record);
  }
  if (request.method === "DELETE") {
    await db.prepare("UPDATE agenda_items SET deleted=1, data='{}' WHERE id=?").bind(id).run();
    return json({ok:true});
  }
  return json({error:"Ação indisponível."},405);
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request, env, url, context); }
      catch (error) {
        console.error(error.message);
        return json({error:"Não foi possível acessar o banco da agenda."},503);
      }
    }
    if (!Object.hasOwn(assets,url.pathname)) return new Response("Página não encontrada.", {status:404});
    const [type, payload] = assets[url.pathname];
    return new Response(Uint8Array.from(atob(payload), char => char.charCodeAt(0)), {
      headers:{...headers,"Content-Type":type,"X-Content-Type-Options":"nosniff"}
    });
  }
};
