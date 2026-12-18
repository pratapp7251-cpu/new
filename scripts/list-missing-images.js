const fs = require("fs");
const path = require("path");
const initSqlJs = require("sql.js");

(async () => {
  try {
    const dbPath = path.join(__dirname, "..", "data", "toolyard.db");
    if (!fs.existsSync(dbPath)) {
      console.error("DB not found:", dbPath);
      process.exit(1);
    }
    const SQL = await initSqlJs();
    const db = new SQL.Database(fs.readFileSync(dbPath));
    const sql = `
      SELECT p.id, p.name,
        COALESCE(NULLIF(TRIM(p.brand), ''), 'Taparia') AS brand,
        COALESCE(NULLIF(p.category_name, ''), 'Uncategorized') AS category,
        COALESCE(p.sub_category, '') AS sub_category
      FROM products p
      LEFT JOIN product_images pi ON pi.product_id = p.id
      WHERE (p.image IS NULL OR TRIM(p.image) = '')
        AND pi.id IS NULL
      ORDER BY category, name
    `;
    const result = db.exec(sql);
    if (!result.length || !result[0].values.length) {
      console.log("No products without images.");
      const total = db.exec("SELECT COUNT(*) FROM products");
      console.log("Total products:", total[0].values[0][0]);
      return;
    }
    const cols = result[0].columns;
    const rows = result[0].values;
    const lines = [cols.join(",")];
    for (const row of rows) {
      lines.push(row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
    }
    const out = path.join(__dirname, "..", "products-without-images.csv");
    fs.writeFileSync(out, lines.join("\n"), "utf8");
    console.log("Found", rows.length, "products without images");
    console.log("Wrote", out);
    rows.slice(0, 30).forEach((r) => console.log("-", r[1], "(" + r[3] + ")"));
    if (rows.length > 30) console.log("...and", rows.length - 30, "more in the CSV");
  } catch (err) {
    console.error("Error:", err.message);
    process.exit(1);
  }
})();
