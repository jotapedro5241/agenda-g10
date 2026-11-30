import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const output = new URL("./public/", import.meta.url);
mkdirSync(new URL("api/items/", output), {recursive:true});

for (const asset of ["app.js", "style.css", "logo.png"]) {
  copyFileSync(new URL("./dist/" + asset, import.meta.url), new URL(asset, output));
}

const html = readFileSync(new URL("./dist/index.html",import.meta.url), "utf8");
writeFileSync(new URL("index.html",output),html.replace(
  'href="/signin-with-chatgpt?return_to=%2F" target="_top"',
  'href="https://agenda-g10-corretora.artisticpretzel16.chatgpt.site/" target="_top"'
).replace(">Entrar para editar</a>",">Editar</a>"));

writeFileSync(new URL("api/items/session.json",output),JSON.stringify({canEdit:false}));
