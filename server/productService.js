// server/productService.js
const { getDb, saveToDisk } = require('./db');

function rowsToObjects(result) {
  const cols = Array.isArray(result?.columns) ? result.columns : [];
  const rows = Array.isArray(result?.rows) ? result.rows : [];

  return rows.map((row) => {
    // Handle both array rows ([val1, val2]) and object rows ({ col1: val1 })
    if (Array.isArray(row)) {
      const obj = {};
      cols.forEach((col, idx) => {
        obj[col] = row[idx];
      });
      return obj;
    }
    return row && typeof row === 'object' ? row : {};
  });
}

function safeParseJson(val) {
  if (!val) return {};
  if (typeof val === 'object') return val;
  try {
    const parsed = JSON.parse(val);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

// Lowest GST-inclusive variant price (same rules as admin, storefront & product page):
// - Rate typed in "Incl. GST" mode  -> used as is
// - Rate typed in "Ex-GST" mode     -> + GST
// - No rate: Incl. GST -> MRP - discount | Ex-GST -> MRP + GST - discount
const MIN_PRICE_SQL = `COALESCE((
  SELECT MIN(NULLIF(ROUND(
    CASE WHEN COALESCE(v.price, 0) > 0
      THEN CASE WHEN v.price_tax_mode = 'inc'
        THEN v.price
        ELSE v.price * (1 + COALESCE(v.gst_percent, products.gst_percent, 18) / 100.0) END
      ELSE COALESCE(v.mrp, 0) * (1 - COALESCE(v.discount_percent, products.discount_percent, 0) / 100.0)
        * (CASE WHEN v.price_tax_mode = 'inc' THEN 1 ELSE 1 + COALESCE(v.gst_percent, products.gst_percent, 18) / 100.0 END)
    END, 0), 0))
  FROM product_variants v WHERE v.product_id = products.id
), 1e18)`;

const ORDER_BY = {
  default: 'category_name ASC, name ASC, created_at DESC, id ASC',
  recent: 'created_at DESC, id DESC',
  'name-asc': 'name COLLATE NOCASE ASC, id ASC',
  'price-asc': `${MIN_PRICE_SQL} ASC, name COLLATE NOCASE ASC, id ASC`,
  'price-desc': `${MIN_PRICE_SQL} DESC, name COLLATE NOCASE ASC, id ASC`,
};

const CATEGORY_SQL = `COALESCE(NULLIF(category_name, ''), 'Uncategorized')`;
const BRAND_SQL = `COALESCE(NULLIF(TRIM(brand), ''), 'Taparia')`;

function buildFilter({ id, category = 'ALL', subCategory = 'ALL', typeName = 'ALL', brand = 'ALL', search = '' }) {
  let where = 'WHERE 1=1';
  const args = [];
  const add = (condition, value) => {
    where += ` AND ${condition}`;
    args.push(value);
  };

  if (id) add('id = ?', id);
  if (category && category !== 'ALL') add(`${CATEGORY_SQL} = ?`, category);
  if (subCategory && subCategory !== 'ALL') add('sub_category = ?', subCategory);
  if (typeName && typeName !== 'ALL') add('type_name = ?', typeName);
  if (brand && brand !== 'ALL') add(`${BRAND_SQL} = ?`, brand);

  const term = String(search || '').trim().toLowerCase();
  if (term) {
    const text = (cols) => `LOWER(${cols.map((c) => `COALESCE(${c}, '')`).join(" || ' ' || ")})`;
    where += ` AND (
      INSTR(${text(['name', 'brand', 'category_name', 'sub_category', 'type_name', 'series', 'finish', 'description'])}, ?) > 0
      OR id IN (
        SELECT product_id FROM product_variants
        WHERE INSTR(${text(['size', 'opening', 'finish', 'packaging', 'sku', 'custom_specs'])}, ?) > 0
      )
    )`;
    args.push(term, term);
  }

  return { where, args };
}

// Without "limit" this returns every matching product (used by the admin panel)
async function getAllSortedProducts({ sort, limit, offset = 0, ...filters } = {}) {
  const db = await getDb();
  const { where, args } = buildFilter(filters);
  const order = `ORDER BY ${Object.hasOwn(ORDER_BY, sort) ? ORDER_BY[sort] : ORDER_BY.default}`;
  const page = limit ? 'LIMIT ? OFFSET ?' : '';
  const pageArgs = limit ? [...args, limit, offset] : args;

  const [prodResult, varResult] = await Promise.all([
    db.execute({
      sql: `SELECT * FROM products ${where} ${order} ${page}`,
      args: pageArgs,
    }),
    db.execute({
      sql: `
        SELECT product_id, size, opening, finish, packaging, sku, mrp, discount_percent, gst_percent, price_tax_mode, price, stock, custom_specs
        FROM product_variants
        WHERE product_id IN (SELECT id FROM products ${where} ${limit ? `${order} ${page}` : ''})
        ORDER BY id ASC
      `,
      args: pageArgs,
    }),
  ]);

  const byProduct = new Map();
  for (const v of rowsToObjects(varResult)) {
    if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, []);
    byProduct.get(v.product_id).push(v);
  }

  return rowsToObjects(prodResult).map((p) => {
    const variants = (byProduct.get(p.id) || []).map((v) => ({
      size: v.size || 'Standard',
      opening: v.opening || '',
      finish: v.finish || '',
      packaging: v.packaging || '',
      sku: v.sku || '',
      mrp: Number(v.mrp) || 0,
      discount_percent: Number(v.discount_percent ?? p.discount_percent ?? 0) || 0,
      gst_percent: Number(v.gst_percent ?? p.gst_percent ?? 18) || 0,
      price_tax_mode: v.price_tax_mode === 'inc' ? 'inc' : 'ex',
      price: Number(v.price) || 0,
      stock: v.stock || 'In Stock',
      custom_specs: safeParseJson(v.custom_specs),
    }));

    return {
      ...p,
      brand: p.brand || 'Taparia',
      sub_category: p.sub_category || '',
      type_name: p.type_name || '',
      discount_percent: Number(p.discount_percent) || 0,
      gst_percent: Number(p.gst_percent ?? 18) || 0,
      variants,
    };
  });
}

async function getSearchSuggestions(query, limit = 4) {
  const term = String(query || '').trim().toLowerCase();
  if (term.length < 2) return [];
  const db = await getDb();
  const like = '%'+term+'%';
  const res = await db.execute({
    sql: `SELECT id, name, category_name, sub_category, type_name, brand
      FROM products
      WHERE LOWER(COALESCE(name,'') || ' ' || COALESCE(category_name,'') || ' ' ||
        COALESCE(sub_category,'') || ' ' || COALESCE(type_name,'') || ' ' || COALESCE(brand,'')) LIKE ?
      ORDER BY CASE WHEN LOWER(name) LIKE ? THEN 0 ELSE 1 END, name COLLATE NOCASE
      LIMIT ?`,
    args: [like, term+'%', Math.min(Math.max(Number(limit)||4,1),4)]
  });
  return rowsToObjects(res);
}

async function countProducts(filters = {}) {
  const db = await getDb();
  const { where, args } = buildFilter(filters);
  const res = await db.execute({ sql: `SELECT COUNT(*) AS total FROM products ${where}`, args });
  return Number(rowsToObjects(res)[0]?.total) || 0;
}

// Product counts used to build the category, subcategory and brand filters
async function getFacets() {
  const db = await getDb();
  const res = await db.execute(`
    SELECT ${CATEGORY_SQL} AS category, COALESCE(sub_category, '') AS sub_category,
           COALESCE(type_name, '') AS type_name, ${BRAND_SQL} AS brand_name, COUNT(*) AS total
    FROM products
    GROUP BY 1, 2, 3, 4
  `);
  return rowsToObjects(res).map((r) => ({
    category: r.category,
    sub_category: r.sub_category,
    type_name: r.type_name,
    brand: r.brand_name,
    total: Number(r.total) || 0,
  }));
}

function isSafeImageUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (s.startsWith('/api/images/') || s.startsWith('/images/')) return !s.includes('..');
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// One representative real product image per category for storefront thumbnails
async function getCategoryImages() {
  const db = await getDb();
  const res = await db.execute(`
    SELECT ${CATEGORY_SQL} AS category, image
    FROM products
    WHERE image IS NOT NULL AND TRIM(image) != ''
    ORDER BY name ASC, id ASC
  `);
  const images = {};
  for (const r of rowsToObjects(res)) {
    if (!images[r.category] && isSafeImageUrl(r.image)) {
      images[r.category] = String(r.image).trim();
    }
  }
  return images;
}

async function createProduct(tool) {
  const db = await getDb();
  const id = tool.id || `tool-${Date.now()}`;
  const categoryName = tool.category || tool.category_name || 'Uncategorized';
  const subCategory = tool.sub_category || '';
  const typeName = tool.type_name || '';
  const brand = tool.brand || 'Taparia';
  const defaultFinish = tool.finish || '';
  const discountPct = Number(tool.discount_percent) || 0;
  const defaultGstPct = Number(tool.gst_percent ?? 18) || 0;

  const variants = (Array.isArray(tool.variants) ? tool.variants : []).map((v, idx) => {
    // "price" and "mrp" are stored exactly as entered, in the chosen tax mode
    const enteredRate = Number(v.price) || 0;
    const vDisc = Number(v.discount_percent ?? discountPct) || 0;
    const vGst = Number(v.gst_percent ?? defaultGstPct) || 0;
    const taxMode = v.price_tax_mode === 'inc' ? 'inc' : 'ex';

    let mrp = Number(v.mrp) || 0;
    if (!mrp && enteredRate > 0) {
      mrp = vDisc > 0 && vDisc < 100
        ? Number((enteredRate / (1 - vDisc / 100)).toFixed(2))
        : enteredRate;
    }

    return {
      size: String(v.size || 'Standard').trim(),
      opening: String(v.opening || '').trim(),
      finish: String(v.finish || defaultFinish).trim(),
      packaging: String(v.packaging || '').trim(),
      sku: String(v.sku || `SKU-${idx + 1}`).trim(),
      mrp,
      discount_percent: vDisc,
      gst_percent: vGst,
      price_tax_mode: taxMode,
      price: enteredRate,
      stock: String(v.stock || 'In Stock').trim(),
      custom_specs: JSON.stringify(safeParseJson(v.custom_specs)),
    };
  });

  await db.execute({
    sql: `INSERT OR IGNORE INTO categories (name) VALUES (?)`,
    args: [categoryName],
  });

  await db.execute({
    sql: `
      INSERT OR REPLACE INTO products (
        id, category_name, sub_category, type_name, brand, name, series, finish,
        discount_percent, gst_percent, description, image
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      id,
      categoryName,
      subCategory,
      typeName,
      brand,
      tool.name,
      tool.series || '',
      defaultFinish,
      discountPct,
      defaultGstPct,
      tool.description || '',
      tool.image || '',
    ],
  });

  await db.execute({
    sql: `DELETE FROM product_variants WHERE product_id = ?`,
    args: [id],
  });

  for (const v of variants) {
    await db.execute({
      sql: `
        INSERT INTO product_variants (
          product_id, size, opening, finish, packaging, sku,
          mrp, discount_percent, gst_percent, price_tax_mode, price, stock, custom_specs
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        v.size,
        v.opening,
        v.finish,
        v.packaging,
        v.sku,
        v.mrp,
        v.discount_percent,
        v.gst_percent,
        v.price_tax_mode,
        v.price,
        v.stock,
        v.custom_specs,
      ],
    });
  }

  await saveToDisk();
  const all = await getAllSortedProducts();
  return all.find((p) => p.id === id);
}

async function deleteProduct(id) {
  const db = await getDb();
  await db.execute({
    sql: `DELETE FROM product_variants WHERE product_id = ?`,
    args: [id],
  });
  await db.execute({
    sql: `DELETE FROM products WHERE id = ?`,
    args: [id],
  });

  await saveToDisk();
}

async function moveProductsAndDeleteCategory(sourceName, targetName) {
  const source = String(sourceName || '').trim();
  const target = String(targetName || '').trim();
  if (!source || !target) throw new Error('Choose both categories.');
  if (source.toLowerCase() === target.toLowerCase()) throw new Error('Choose a different destination category.');

  const db = await getDb();
  const sourceCheck = await db.execute({ sql: 'SELECT name FROM categories WHERE name = ?', args: [source] });
  const targetCheck = await db.execute({ sql: 'SELECT name FROM categories WHERE name = ?', args: [target] });
  if (!rowsToObjects(sourceCheck).length) throw new Error('Source category not found.');
  if (!rowsToObjects(targetCheck).length) throw new Error('Destination category not found.');

  await db.execute({ sql: 'UPDATE products SET category_name = ? WHERE category_name = ?', args: [target, source] });
  await db.execute({ sql: 'DELETE FROM categories WHERE name = ?', args: [source] });
  await saveToDisk();
}

async function deleteEmptyCategory(categoryName) {
  const name = String(categoryName || '').trim();
  if (!name) throw new Error('Choose a category.');
  const db = await getDb();
  const category = await db.execute({ sql: 'SELECT name FROM categories WHERE name = ?', args: [name] });
  if (!rowsToObjects(category).length) throw new Error('Category not found.');
  const countResult = await db.execute({
    sql: 'SELECT COUNT(*) AS count FROM products WHERE category_name = ?',
    args: [name],
  });
  const count = Number(rowsToObjects(countResult)[0]?.count || 0);
  if (count > 0) throw new Error('This category contains ' + count + ' product(s). Use merge instead.');
  await db.execute({ sql: 'DELETE FROM categories WHERE name = ?', args: [name] });
  await saveToDisk();
}

async function getSortedCategories() {
  const db = await getDb();
  const res = await db.execute(`SELECT name FROM categories ORDER BY name ASC`);
  return rowsToObjects(res)
    .map((r) => r.name)
    .filter(Boolean);
}

module.exports = {
  getAllSortedProducts,
  countProducts,
  getFacets,
  getCategoryImages,
  getSearchSuggestions,
  createProduct,
  deleteProduct,
  getSortedCategories,
  moveProductsAndDeleteCategory,
  deleteEmptyCategory,
};