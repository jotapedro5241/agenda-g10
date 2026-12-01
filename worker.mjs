import { assets } from "./assets.js";

const types = new Set(["tarefa","evento","linkedin","instagram","tiktok"]);
const statuses = new Set(["A fazer","Em produção","Em aprovação","Programado","Concluído"]);
const headers = {"Cache-Control":"private, no-store"};
const INSTAGRAM_ACCOUNT_NAME = "corretorag10";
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
  const retryAfter = new Date(now.getTime()-5*60*1000).toISOString();
  const claim = await db.prepare(`INSERT INTO instagram_sync_state
    (name,last_attempt_at,last_success_at,last_error) VALUES ('daily_views',?,NULL,0)
    ON CONFLICT(name) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,last_error=0
    WHERE instagram_sync_state.last_attempt_at IS NULL OR instagram_sync_state.last_attempt_at < ?`
  ).bind(timestamp,retryAfter).run();
  if (!claim.meta?.changes) return false;
  try {
    const url = new URL("https://connectors.windsor.ai/instagram");
    url.searchParams.set("fields","date,views,account_name");
    url.searchParams.set("date_preset","last_30d");
    url.searchParams.set("api_key",apiKey);
    const requestViews = () => fetch(url,{signal:AbortSignal.timeout(15000)});
    let response = await requestViews();
    if (response.status === 400) {
      const detail = await response.text();
      if (/date|days|range|history/i.test(detail) && !/account.*not available|api.key|unauthori[sz]ed/i.test(detail)) {
        url.searchParams.set("date_preset","last_7d");
        response = await requestViews();
      } else {
        const reason = /account.*not available/i.test(detail) ? "account unavailable"
          : /api.key|unauthori[sz]ed/i.test(detail) ? "credential rejected" : "other bad request";
        console.warn("Windsor Instagram rejection:", reason);
      }
    }
    if (!response.ok) {
      console.warn("Windsor Instagram request status:", response.status);
      throw new Error("Windsor request failed");
    }
    const payload = await response.json();
    const rows = Array.isArray(payload) ? payload : payload?.data;
    if (!Array.isArray(rows)) throw new Error("Windsor response was invalid");
    const daily = new Map();
    for (const row of rows) {
      if (String(row?.account_name ?? "").toLowerCase() !== INSTAGRAM_ACCOUNT_NAME) continue;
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

async function instagramKey(env) {
  if (env.WINDSOR_API_KEY) return env.WINDSOR_API_KEY;
  if (!env.WINDSOR_STORAGE_KEY) return null;
  await ensureWindsorSettings(env.DB);
  const setting = await env.DB.prepare("SELECT iv, ciphertext FROM windsor_settings WHERE id=1").first();
  if (!setting) return null;
  const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
  const plaintext = await crypto.subtle.decrypt(
    {name:"AES-GCM", iv:decode(setting.iv)}, await windsorStorageKey(env), decode(setting.ciphertext)
  );
  return new TextDecoder().decode(plaintext);
}

function ensureWindsorSettings(db) {
  return db.prepare("CREATE TABLE IF NOT EXISTS windsor_settings (id INTEGER PRIMARY KEY CHECK (id=1), iv TEXT NOT NULL, ciphertext TEXT NOT NULL)").run();
}

function windsorStorageKey(env) {
  const bytes = Uint8Array.from(atob(env.WINDSOR_STORAGE_KEY), char => char.charCodeAt(0));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function canEditAgenda(request, env) {
  return Boolean(env.AGENDA_EDITOR_EMAIL && request.headers.get("oai-authenticated-user-email")?.toLowerCase() === env.AGENDA_EDITOR_EMAIL.toLowerCase());
}

function windsorPage(message, status = 200, body = "") {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Windsor.ai · Agenda G10</title><main><h1>Configurar Windsor.ai</h1><p>${message}</p>${body}</main></html>`, {
    status,
    headers: {...headers, "Content-Type":"text/html; charset=utf-8", "Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}
  });
}

async function windsorFormSignature(env, expires) {
  const secret = Uint8Array.from(atob(env.WINDSOR_STORAGE_KEY), char => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", secret, {name:"HMAC", hash:"SHA-256"}, false, ["sign", "verify"]);
  return {key, message:new TextEncoder().encode("agenda-g10:windsor-form:" + expires)};
}

async function configureWindsor(request, env) {
  if (!canEditAgenda(request, env)) {
    return windsorPage("Entre com a conta responsável pela agenda.", 403,
      '<a href="/signin-with-chatgpt?return_to=%2Fconfigurar-windsor">Entrar com ChatGPT</a>');
  }
  if (env.WINDSOR_API_KEY) return windsorPage("A chave já está configurada no ambiente.");
  if (!env.DB || !env.WINDSOR_STORAGE_KEY) return windsorPage("O armazenamento seguro ainda não está disponível.", 503);
  if (request.method === "GET") {
    const expires = Date.now() + 15 * 60 * 1000;
    const {key, message} = await windsorFormSignature(env, expires);
    const signature = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, message))));
    return windsorPage("Cole a chave de API do Windsor.ai.", 200,
      `<form method="post"><input type="hidden" name="expires" value="${expires}"><input type="hidden" name="signature" value="${signature}"><label for="key">Chave de API</label> <input id="key" name="key" type="password" required maxlength="256" autocomplete="off"> <button>Salvar chave</button></form>`);
  }
  if (request.method !== "POST") return windsorPage("Método indisponível.", 405);
  const form = await request.formData().catch(() => null);
  const expires = Number(form?.get("expires"));
  const signature = form?.get("signature");
  const retry = () => windsorPage("O formulário expirou. Abra um novo formulário.", 403, '<a href="/configurar-windsor">Abrir formulário</a>');
  if (!Number.isSafeInteger(expires) || expires <= Date.now() || typeof signature !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return retry();
  const signed = await windsorFormSignature(env, expires);
  const bytes = Uint8Array.from(atob(signature), char => char.charCodeAt(0));
  if (!await crypto.subtle.verify("HMAC", signed.key, bytes, signed.message)) return retry();
  const key = form?.get("key");
  if (typeof key !== "string" || !/^[!-~]{16,256}$/.test(key.trim())) {
    return windsorPage("Chave inválida. Volte e confira o valor.", 400);
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {name:"AES-GCM", iv}, await windsorStorageKey(env), new TextEncoder().encode(key.trim())
  );
  const encode = bytes => btoa(String.fromCharCode(...bytes));
  await ensureWindsorSettings(env.DB);
  await env.DB.prepare("INSERT INTO windsor_settings(id,iv,ciphertext) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET iv=excluded.iv,ciphertext=excluded.ciphertext")
    .bind(encode(iv), encode(new Uint8Array(ciphertext))).run();
  return windsorPage("Chave salva. Abra o gráfico para iniciar a sincronização.", 200, '<a href="https://agenda-g10.vercel.app/#insights">Abrir gráfico</a>');
}

async function instagramInsights(db, env, context) {
  await ensureInstagramTables(db);
  let rows = (await db.prepare("SELECT date,views,updated_at FROM instagram_daily_views ORDER BY date").all()).results;
  let state = await db.prepare("SELECT last_attempt_at,last_success_at,last_error FROM instagram_sync_state WHERE name='daily_views'").first();
  const apiKey = await instagramKey(env);
  const configured = Boolean(apiKey);
  const now = Date.now();
  const lastSuccess = Date.parse(state?.last_success_at || "") || 0;
  const lastAttempt = Date.parse(state?.last_attempt_at || "") || 0;
  const retryWindow = 5*60*1000;
  const due = configured && now-lastSuccess >= 24*60*60*1000 && now-lastAttempt >= retryWindow;
  if (due && rows.length && context?.waitUntil) {
    context.waitUntil(syncInstagramViews(db,apiKey));
  } else if (due) {
    await syncInstagramViews(db,apiKey);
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
  if (item.endDate) {
    if (typeof item.endDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.endDate) || item.endDate < item.date) return null;
    const end = new Date(item.endDate + "T12:00:00Z");
    if (!Number.isFinite(+end) || end.toISOString().slice(0,10) !== item.endDate) return null;
    record.endDate = item.endDate;
  }
  for (const [key,limit] of [["time",5],["owner",100],["notes",5000],["link",2048],["completedAt",40],["previousStatus",40]]) {
    if (item[key] === undefined) continue;
    if (typeof item[key] !== "string" || item[key].length > limit) return null;
    record[key] = item[key];
  }
  return record;
}
const editorCookie = "__Host-agenda-editor";
const editorSessionSeconds = 8 * 60 * 60;
const encoder = new TextEncoder();

async function agendaSessionKey(code) {
  return crypto.subtle.importKey("raw", encoder.encode(code), {name:"HMAC",hash:"SHA-256"}, false, ["sign","verify"]);
}

function findEditorCookie(request) {
  return request.headers.get("Cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(editorCookie + "="))?.slice(editorCookie.length + 1);
}

async function hasAgendaSession(request, code) {
  const match = code && findEditorCookie(request)?.match(/^(\d{10})\.([a-f0-9]{64})$/);
  if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return false;
  const signature = Uint8Array.from(match[2].match(/../g), pair => parseInt(pair,16));
  return crypto.subtle.verify("HMAC", await agendaSessionKey(code), signature, encoder.encode("agenda-editor:" + match[1]));
}

async function unlockAgenda(request, env, url) {
  if (!env.AGENDA_EDIT_CODE || request.headers.get("Origin") !== url.origin) return json({error:"Acesso indisponível."},403);
  const body = await request.json().catch(() => null);
  if (typeof body?.code !== "string" || body.code.length > 128) return json({error:"Código inválido."},403);
  const expected = new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(env.AGENDA_EDIT_CODE)));
  const actual = new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(body.code)));
  if (expected.reduce((diff,byte,index) => diff | (byte ^ actual[index]),0)) return json({error:"Código inválido."},403);
  const expiry = Math.floor(Date.now() / 1000) + editorSessionSeconds;
  const signed = await crypto.subtle.sign("HMAC",await agendaSessionKey(env.AGENDA_EDIT_CODE),encoder.encode("agenda-editor:" + expiry));
  const signature = Array.from(new Uint8Array(signed), byte => byte.toString(16).padStart(2,"0")).join("");
  const response = json({canEdit:true,codeEnabled:true});
  response.headers.set("Set-Cookie",`${editorCookie}=${expiry}.${signature}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${editorSessionSeconds}`);
  return response;
}

async function api(request, env, url, context) {
  const db = env.DB;
  const isSession = url.pathname === "/api/items/session";
  if (isSession && request.method === "POST") return unlockAgenda(request,env,url);
  const canEdit = canEditAgenda(request, env) || await hasAgendaSession(request,env.AGENDA_EDIT_CODE);
  if (isSession && request.method === "GET") return json({canEdit,codeEnabled:Boolean(env.AGENDA_EDIT_CODE)});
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

const publicAgendaOrigin = "https://agenda-g10.vercel.app";

async function publicTaskCreation(request, env) {
  if (request.headers.get("Origin") !== publicAgendaOrigin) return json({error:"Origem inválida."},403);
  const cors = {
    "Access-Control-Allow-Origin":publicAgendaOrigin,
    "Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"Content-Type",
    "Vary":"Origin"
  };
  const reply = (body, status = 200) => Response.json(body,{status,headers:{...headers,...cors}});
  if (request.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  if (request.method !== "POST") return reply({error:"Método indisponível."},405);
  if (!env.DB) return reply({error:"Cadastro indisponível."},503);
  const input = await request.json().catch(() => null);
  const record = normalize(input?.record);
  if (!record) return reply({error:"Confira os dados do registro."},400);
  await env.DB.prepare("INSERT INTO agenda_items (id,data) VALUES (?,?) ON CONFLICT(id) DO NOTHING")
    .bind(record.id,JSON.stringify(record)).run();
  const saved = await env.DB.prepare("SELECT data FROM agenda_items WHERE id=? AND deleted=0").bind(record.id).first();
  if (!saved || saved.data !== JSON.stringify(record)) return reply({error:"Não foi possível confirmar este cadastro."},409);
  return reply(record,201);
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname === "/api/cadastrar-tarefa") return publicTaskCreation(request, env);
    if (url.pathname === "/configurar-windsor") {
      try { return await configureWindsor(request, env); }
      catch { return windsorPage("Não foi possível acessar a configuração do Windsor.ai.", 503); }
    }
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

