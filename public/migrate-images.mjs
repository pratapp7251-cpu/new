// migrate-images.mjs
// One-time import of the files in public/images into the product_images table.
//
// Put this file in the same folder as sync-server.mjs (public), then from "hw sr" run:
//   node public/migrate-images.mjs --dry      (preview only, changes nothing)
//   node public/migrate-images.mjs            (migrate into Turso)
//   node public/migrate-images.mjs --local    (migrate into the local database instead)
//
// Optional .env settings:
//   IMAGE_COLUMN=image          column in "products" that holds the image path
//   IMAGES_DIR=C:\path\to\images
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import sharp from "sharp";
import { createClient } from "@libsql/client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config({ path: path.join(__dirname, "../.env") });

const DRY = process.argv.includes("--dry");
const USE_LOCAL = process.argv.includes("--local");
const IMAGE_COLUMN = process.env.IMAGE_COLUMN || "image";
const IMAGES_DIR = process.env.IMAGES_DIR || path.join(__dirname, "images");

const db = USE_LOCAL
  ? createClient({ url: process.env.LOCAL_DB_URL || pathToFileURL(path.join(__dirname, "../data/toolyard.db")).href })
  : createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

console.log(`Target: ${USE_LOCAL ? "local database" : "Turso"}${DRY ? " (dry run)" : ""}`);
console.log(`Images folder: ${IMAGES_DIR}`);

const q = (n) => '"' + n.replaceAll('"', '""') + '"';

const info = await db.execute("PRAGMA table_info(products)");
const columns = info.rows.map((r) => r.name);
if (!columns.includes(IMAGE_COLUMN)) {
  console.error(`\nColumn "${IMAGE_COLUMN}" not found in products. Columns are: ${columns.join(", ")}`);
  console.error("Set IMAGE_COLUMN=<name> in .env and run again.");
  process.exit(1);
}

if (!DRY) {
  await db.execute(`CREATE TABLE IF NOT EXISTS product_images (
    id TEXT PRIMARY KEY,
    product_id INTEGER NOT NULL,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
}

const col = q(IMAGE_COLUMN);
const rows = (await db.execute(
  `SELECT id, ${col} AS img FROM products
   WHERE ${col} IS NOT NULL AND ${col} != '' AND ${col} NOT LIKE '/api/images/%'`
)).rows;
console.log(`Products with a file-based image: ${rows.length}\n`);

const done = new Map(); // file name -> image id, so a file used by several products is stored once
const tableInfo = await db.execute("PRAGMA table_info(product_images)");
if (tableInfo.rows.length) {
  const existing = await db.execute(`
    SELECT pi.id, p.image
    FROM product_images pi
    JOIN products p ON p.id = pi.product_id
    WHERE p.image IS NOT NULL AND p.image != ''
  `);
  for (const row of existing.rows) {
    const base = path.basename(String(row.image).split("?")[0]);
    done.set(base, row.id);
  }
}
const missing = [];
let migrated = 0, savedBytes = 0;

for (const row of rows) {
  const base = path.basename(String(row.img).split("?")[0]);
  const file = path.join(IMAGES_DIR, base);
  let url = done.get(base) ? `/api/images/${done.get(base)}` : null;

  if (!url) {
    let input;
    try { input = await readFile(file); }
    catch { missing.push({ product: row.id, file: base }); continue; }

    if (DRY) { migrated++; continue; }

    const data = await sharp(input).rotate().resize({ width: 1000, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    const imageId = randomUUID();
    await db.execute({
      sql: "INSERT INTO product_images (id, product_id, mime, data) VALUES (?,?,?,?)",
      args: [imageId, row.id, "image/webp", data],
    });
    done.set(base, imageId);
    savedBytes += data.length;
    url = `/api/images/${imageId}`;
  }

  if (!DRY) await db.execute({ sql: `UPDATE products SET ${col} = ? WHERE id = ?`, args: [url, row.id] });
  migrated++;
}

console.log(`${DRY ? "Would migrate" : "Migrated"}: ${migrated} products`);
if (!DRY) console.log(`Stored about ${(savedBytes / 1024 / 1024).toFixed(1)} MB of images`);
if (missing.length) {
  console.log(`\nFile not found for ${missing.length} products (left unchanged):`);
  for (const m of missing.slice(0, 30)) console.log(`  product ${m.product}: ${m.file}`);
  if (missing.length > 30) console.log(`  ...and ${missing.length - 30} more`);
}
console.log("\nOriginal files in the images folder were not touched or deleted.");
