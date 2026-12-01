import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";

const output = new URL("./dist/server/", import.meta.url);
mkdirSync(output, {recursive:true});
const assets = {};
const versioned = {};
for (const [name,type] of [
  ["index.html","text/html; charset=utf-8"],
  ["style.css","text/css; charset=utf-8"],
  ["app.js","text/javascript; charset=utf-8"],
  ["logo.png","image/png"]
]) {
  const data = readFileSync(new URL("./dist/" + name, import.meta.url));
  if (name === "app.js") {
    const hash = createHash("sha256").update(data).digest("hex").slice(0,12);
    versioned[name] = hash + "-" + name;
    assets["/" + versioned[name]] = [type,data.toString("base64")];
  }
  assets[name === "index.html" ? "/" : "/" + name] = [type,data.toString("base64")];
}
const html = Buffer.from(assets["/"][1],"base64").toString("utf8")
  .replace(/<link\s+rel="stylesheet"\s+href="style\.css"\s*\/?>/,() =>
    "<style>" + Buffer.from(assets["/style.css"][1],"base64").toString("utf8") + "</style>")
  .replace('src="app.js"',`src="/${versioned["app.js"]}"`);
assets["/"][1] = Buffer.from(html).toString("base64");
copyFileSync(new URL("./worker.mjs", import.meta.url), new URL("index.js",output));
writeFileSync(new URL("assets.js", output), "export const assets = " + JSON.stringify(assets) + ";\n");
