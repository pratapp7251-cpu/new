const fs = require("fs");
const path = require("path");
const BASE = "https://raw.githubusercontent.com/pratapp7251-cpu/new/main/public";
const map = JSON.parse(fs.readFileSync("scripts/taparia_images.json", "utf8"));
const web = {
  "taparia-48-a-cut-off-wheel-gold-series-235": "https://unboxtools.com/wp-content/uploads/2026/10/Taparia-Double-Net-Black-Cut-Off-Wheel-COWG-04__1.jpg",
  "taparia-48-c-cut-off-wheel-gold-series-237": "https://unboxtools.com/wp-content/uploads/2026/10/Taparia-Double-Net-Green-Cut-Off-Wheel-COWG-2GR-04__1.jpg",
  "taparia-48-b-cut-off-wheel-silver-series-236": "https://unboxtools.com/wp-content/uploads/2026/10/Taparia-Double-Net-Black-Cut-Off-Wheel-COWS-04__1.jpg",
  "taparia-48-d-cut-off-wheel-silver-series-238": "https://unboxtools.com/wp-content/uploads/2026/10/Taparia-Double-Net-Green-Cut-Off-Wheel-COWS-2GR-04__1.jpg"
};
function parse(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i+1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else {
      if (c === '"') q = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i+1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.some(x => x !== "")) rows.push(row);
        row = [];
      } else cur += c;
    }
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const esc = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
const norm = s => String(s||"").trim().toLowerCase().replace(/\s+/g," ");
const byKey = new Map(Object.entries(map).map(([k,v]) => [norm(k), v]));
const byName = new Map();
for (const [k,v] of Object.entries(map)) {
  const name = k.includes("__") ? k.slice(k.indexOf("__")+2) : k;
  const n = norm(name);
  if (!byName.has(n)) byName.set(n, []);
  byName.get(n).push({ k, v });
}
const src = fs.existsSync("products-without-images.csv")
  ? "products-without-images.csv"
  : process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error("Put products-without-images.csv in this folder, or pass its path as an argument.");
  process.exit(1);
}
const rows = parse(fs.readFileSync(src, "utf8"));
const out = ["id,name,brand,category,sub_category,image_url,image_path"];
let matched = 0;
for (const r of rows.slice(1)) {
  if (!r[0]) continue;
  const [id, name, brand, category, sub] = r;
  let image_path = "", image_url = "";
  if (web[id]) { image_url = web[id]; matched++; }
  else {
    let p = byKey.get(norm(sub + "__" + name));
    if (!p) {
      const cands = byName.get(norm(name)) || [];
      if (cands.length === 1) p = cands[0].v;
      else if (cands.length > 1) {
        const sn = norm(sub).replace(/[^a-z0-9]+/g,"");
        const hit = cands.find(c => norm(c.k).replace(/[^a-z0-9]+/g,"").includes(sn));
        if (hit) p = hit.v;
      }
    }
    if (p) { image_path = p; image_url = BASE + p; matched++; }
  }
  out.push([id, name, brand, category, sub, image_url, image_path].map(esc).join(","));
}
fs.writeFileSync("products-with-image-urls.csv", out.join("\n") + "\n");
console.log("Wrote products-with-image-urls.csv — matched", matched, "of", out.length - 1);
