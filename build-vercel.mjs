import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const output = new URL("./public/", import.meta.url);
mkdirSync(new URL("api/items/", output), {recursive:true});

for (const asset of ["app.js", "style.css", "logo.png"]) {
  copyFileSync(new URL("./dist/" + asset, import.meta.url), new URL(asset, output));
}

const html = readFileSync(new URL("./dist/index.html",import.meta.url), "utf8");
const publicHtml = html.replace(/<a id="signIn"[^>]*>[^<]*<\/a>/, "")
  .replace(/(href|src)="(style\.css|app\.js)"/g, (_, attr, asset) => {
    const hash = createHash("sha256").update(readFileSync(new URL(asset, output))).digest("hex").slice(0, 12);
    return `${attr}="${asset}?v=${hash}"`;
  });
writeFileSync(new URL("index.html", output), publicHtml);

writeFileSync(new URL("api/items/session.json",output),JSON.stringify({canEdit:false}));
