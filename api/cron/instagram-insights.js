export default async function handler(request, response) {
  response.setHeader("Cache-Control","no-store");
  if (request.method !== "GET") {
    response.setHeader("Allow","GET");
    return response.status(405).json({error:"Método indisponível."});
  }
  try {
    const upstream = await fetch("https://agenda-g10-corretora.artisticpretzel16.chatgpt.site/api/instagram-insights",{cache:"no-store"});
    if (!upstream.ok) return response.status(502).json({error:"Não foi possível atualizar os dados do Instagram."});
    const result = await upstream.json();
    if (!result.configured) return response.status(503).json({error:"A integração do Windsor.ai ainda não está configurada no Worker."});
    return response.status(200).json({ok:true,syncing:Boolean(result.syncing),updatedAt:result.updatedAt || null});
  } catch {
    return response.status(502).json({error:"Não foi possível atualizar os dados do Instagram."});
  }
}
