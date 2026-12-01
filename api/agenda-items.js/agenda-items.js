const upstream = "https://agenda-g10-corretora.artisticpretzel16.chatgpt.site";
const publicOrigin = "https://agenda-g10.vercel.app";

module.exports = async function handler(req, res) {
  const item = req.query?.item ?? "";
  if (typeof item !== "string" || !/^[a-zA-Z0-9_-]*$/.test(item)) return res.status(404).json({error:"Rota inválida."});
  const path = "/api/items" + (item ? "/" + item : "");
  const method = req.method;
  if (!["GET","POST","PUT","DELETE"].includes(method)) return res.status(405).end();
  if (method !== "GET" && req.headers.origin !== publicOrigin) return res.status(403).json({error:"Origem inválida."});
  const headers = {};
  const cookie = req.headers.cookie?.match(/(?:^|;\s*)(__Host-agenda-editor=[^;]+)/)?.[1];
  if (cookie) headers.Cookie = cookie;
  if (method !== "GET") headers.Origin = upstream;
  const hasBody = method === "POST" || method === "PUT";
  if (hasBody) headers["Content-Type"] = "application/json";
  try {
    const response = await fetch(upstream + path,{
      method,headers,redirect:"error",
      ...(hasBody ? {body:typeof req.body === "string" ? req.body : JSON.stringify(req.body)} : {})
    });
    const session = response.headers.get("Set-Cookie");
    if (path.endsWith("/session") && session?.startsWith("__Host-agenda-editor=")) res.setHeader("Set-Cookie",session);
    res.setHeader("Cache-Control","private, no-store");
    res.setHeader("Content-Type","application/json");
    return res.status(response.status).send(await response.text());
  } catch {
    return res.status(502).json({error:"Não foi possível conectar à agenda."});
  }
};
