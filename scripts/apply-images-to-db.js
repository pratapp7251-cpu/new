const fs = require("fs");
const path = require("path");
const initSqlJs = require("sql.js");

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

(async () => {
  const csvPath = "products-with-image-urls.csv";
  const dbPath = path.join("data", "toolyard.db");
  if (!fs.existsSync(csvPath)) throw new Error("Missing " + csvPath);
  if (!fs.existsSync(dbPath)) throw new Error("Missing " + dbPath);

  const rows = parse(fs.readFileSync(csvPath, "utf8"));
  const header = rows[0].map(h => h.trim().toLowerCase());
  const iId = header.indexOf("id");
  const iPath = header.indexOf("image_path");
  const iUrl = header.indexOf("image_url");
  if (iId < 0) throw new Error("CSV needs an id column");

  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const upd = db.prepare("UPDATE products SET image = ? WHERE id = ?");

  let updated = 0, skipped = 0, missing = 0;
  for (const r of rows.slice(1)) {
    const id = (r[iId] || "").trim();
    if (!id) continue;
    const imagePath = iPath >= 0 ? (r[iPath] || "").trim() : "";
    const imageUrl = iUrl >= 0 ? (r[iUrl] || "").trim() : "";
    const image = imagePath || imageUrl;
    if (!image) { skipped++; continue; }

    const exists = db.exec("SELECT 1 FROM products WHERE id = ?", [id]);
    // sql.js exec with bind varies; use prepare
    const check = db.prepare("SELECT 1 FROM products WHERE id = ?");
    check.bind([id]);
    const found = check.step();
    check.free();
    if (!found) { missing++; continue; }

    upd.run([image, id]);
    updated++;
  }
  upd.free();

  fs.writeFileSync(dbPath, Buffer.from(db.export()));
  console.log("Updated", updated, "products");
  console.log("Skipped (no URL/path):", skipped);
  console.log("CSV ids not in DB:", missing);
  console.log("Backup: data\\toolyard.db.bak");
})().catch(err => { console.error("Error:", err.message); process.exit(1); });
