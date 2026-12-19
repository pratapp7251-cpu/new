// server/routes.js
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const cheerio = require('cheerio');
const {
  getAllSortedProducts,
  countProducts,
  getFacets,
  getCategoryImages,
  getSearchSuggestions,
  createProduct,
  deleteProduct,
  getSortedCategories,
  moveProductsAndDeleteCategory,
  deleteEmptyCategory
} = require('./productService');
const { getDb } = require('./db');
const { saveImageLocallyByProductName } = require('./imageHelper');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function extractProductFromHtml(html, pageUrl) {
  const $ = cheerio.load(html);

  // Check JSON-LD Product schema first (commonly used on e-commerce product pages)
  let ldProduct = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).html());
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];
      const found = items.find(
        item => item && (item['@type'] === 'Product' || (Array.isArray(item['@type']) && item['@type'].includes('Product')))
      );
      if (found) ldProduct = found;
    } catch (_) {}
  });

  // 1. Extract Product Name
  const name =
    (ldProduct && ldProduct.name) ||
    $('meta[property="og:title"]').attr('content') ||
    $('h1').first().text().trim() ||
    $('title').text().trim() ||
    '';

  // 2. Extract Description
  const description =
    (ldProduct && ldProduct.description) ||
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    '';

  // 3. Extract Product Image & resolve relative paths
  let image =
    (ldProduct && (Array.isArray(ldProduct.image) ? ldProduct.image[0] : (ldProduct.image && ldProduct.image.url) || ldProduct.image)) ||
    $('meta[property="og:image"]').attr('content') ||
    $('img[src*="product"], .product-image img, img').first().attr('src') ||
    '';
  if (image && !image.startsWith('http')) {
    try {
      image = new URL(image, pageUrl).href;
    } catch (_) {}
  }

  // 4. Extract Price (checks JSON-LD offers, meta tags, itemprop, or common price elements)
  const offer = ldProduct && ldProduct.offers
    ? (Array.isArray(ldProduct.offers) ? ldProduct.offers[0] : ldProduct.offers)
    : null;

  // Add inside extractProductFromHtml(html, pageUrl) in server/routes.js
const brand =
  (ldProduct && (typeof ldProduct.brand === 'string' ? ldProduct.brand : ldProduct.brand?.name)) ||
  $('[itemprop="brand"]').text().trim() ||
  '';

const specs = {};
$('table tr, .spec-row, [class*="specification"] tr, [class*="spec"] li').each((_, el) => {
  const cells = $(el).find('th, td');
  if (cells.length >= 2) {
    const key = $(cells[0]).text().replace(/[:\s]+$/g, '').trim();
    const val = $(cells[1]).text().trim();
    if (key && val && key.length < 45 && val.length < 150) {
      specs[key] = val;
    }
  }
});

// Return brand & specs alongside name, description, image, price, sku:
// { name, brand: brand || specs['Brand'] || '', description, image, price, sku, specs }
  const rawPrice =
    (offer && (offer.price || offer.lowPrice)) ||
    $('meta[property="product:price:amount"]').attr('content') ||
    $('[itemprop="price"]').attr('content') ||
    $('[class*="price"], [id*="price"]').first().text() ||
    '';

  const price = parseFloat(String(rawPrice).replace(/[^0-9.]/g, '')) || 0;

  // 5. Extract SKU if present
  const sku =
    (ldProduct && (ldProduct.sku || ldProduct.mpn)) ||
    $('[itemprop="sku"]').text().trim() ||
    $('[class*="sku"]').first().text().replace(/sku[:\s]*/i, '').trim() ||
    '';

  return {
    name: String(name).trim(),
    description: String(description).trim(),
    image: String(image || '').trim(),
    price,
    sku: String(sku).trim()
  };
  
}

async function scrapeSingleProduct(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-IN,en;q=0.9'
    }
  });

  if (!response.ok) {
    throw new Error(`Failed to load page (Status ${response.status})`);
  }

  const html = await response.text();
  return extractProductFromHtml(html, url);
}

// Single URL scraper endpoint
router.post('/scrape', async (req, res) => {
  try {
    const { url } = req.body;
    if (!url || !url.startsWith('http')) {
      return res.status(400).json({ error: 'Please provide a valid http/https URL.' });
    }

    const scraped = await scrapeSingleProduct(url);
    res.json(scraped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk URL scraper endpoint (optionally saves directly into SQLite)
router.post('/scrape-bulk', async (req, res) => {
  try {
    const { urls, category = 'Spanners & Wrenches', finish = 'Cr-V Satin Chrome', autoSave = true } = req.body;

    if (!Array.isArray(urls) || urls.length === 0) {
      return res.status(400).json({ error: 'Please provide an array of URLs.' });
    }

    const cleanUrls = urls
      .map(u => String(u || '').trim())
      .filter(u => u.startsWith('http'));

    const results = [];

    for (let i = 0; i < cleanUrls.length; i++) {
      const url = cleanUrls[i];
      try {
        const scraped = await scrapeSingleProduct(url);
        const productName = scraped.name || 'Untitled Tool';
        let imagePath = scraped.image;

        if (imagePath) {
          imagePath = await saveImageLocallyByProductName(imagePath, productName);
        }

        const productPayload = {
          id: `tool-${Date.now()}-${i}`,
          category,
          name: productName,
          series: '',
          finish,
          description: scraped.description,
          image: imagePath,
          variants: [
            {
              size: 'Standard',
              sku: scraped.sku || `SKU-${Date.now().toString().slice(-4)}-${i + 1}`,
              price: scraped.price || 0,
              stock: 'In Stock'
            }
          ]
        };

        let saved = productPayload;
        if (autoSave) {
          saved = await createProduct(productPayload);
        }

        results.push({ url, ok: true, product: saved });
      } catch (err) {
        results.push({ url, ok: false, error: err.message });
      }

      if (i < cleanUrls.length - 1) {
        await sleep(700);
      }
    }

    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// One-time migration endpoint to download existing external product images locally
router.post('/migrate-images', async (req, res) => {
  try {
    const products = await getAllSortedProducts({ category: 'ALL', search: '' });
    const updated = [];

    for (const p of products) {
      if (p.image && !p.image.startsWith('/images/')) {
        const localPath = await saveImageLocallyByProductName(p.image, p.name);
        if (localPath !== p.image) {
          await createProduct({
            ...p,
            category: p.category_name,
            image: localPath
          });
          updated.push({ id: p.id, name: p.name, image: localPath });
        }
      }
    }

    res.json({ updatedCount: updated.length, updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/categories', async (req, res) => {
  try {
    const categories = await getSortedCategories();
    res.json({ categories });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/categories/:name', async (req, res) => {
  try {
    const source = decodeURIComponent(req.params.name);
    if (req.body?.emptyOnly === true) {
      await deleteEmptyCategory(source);
      return res.json({ success: true, deleted: source });
    }
    const target = String(req.body?.moveTo || '').trim();
    await moveProductsAndDeleteCategory(source, target);
    res.json({ success: true, movedTo: target });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/search-suggestions', async (req, res) => {
  try {
    const suggestions = await getSearchSuggestions(req.query.q, 4);
    res.set('Cache-Control', 'no-store');
    res.json({ suggestions });
  } catch (err) {
    res.status(500).json({ error: err.message, suggestions: [] });
  }
});

router.get('/products', async (req, res) => {
  try {
    const { id, category, subCategory, typeName, brand, search, sort } = req.query;
    const filters = { id, category, subCategory, typeName, brand, search };

    // no limit: return everything, as before
    if (!req.query.limit) {
      const products = await getAllSortedProducts({ ...filters, sort });
      return res.json({ products, total: products.length });
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const [products, total] = await Promise.all([
      getAllSortedProducts({ ...filters, sort, limit, offset }),
      countProducts(filters)
    ]);
    res.json({ products, total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/products/:id/related', async (req, res) => {
  try {
    const catalogue = await getAllSortedProducts({});
    const normalize = value => String(value ?? '').trim().toLowerCase();
    const requestedId = String(req.params.id ?? '').trim();
    const p = catalogue.find(item => String(item.id ?? '').trim() === requestedId);
    if (!p) return res.json({ products: [] });

    const subCategory = normalize(p.sub_category);
    const typeName = normalize(p.type_name);
    const category = normalize(p.category_name);
    const currentName = normalize(p.name);

    // Use a strict relevance tier: don't mix unrelated subcategories
    // (e.g. Allen Keys) into a Wrench recommendation carousel.
    let tier = [];
    if (subCategory) {
      tier = catalogue.filter(item =>
        String(item.id ?? '').trim() !== requestedId &&
        normalize(item.name) !== currentName &&
        normalize(item.sub_category) === subCategory
      );
    }
    if (!tier.length && typeName) {
      tier = catalogue.filter(item =>
        String(item.id ?? '').trim() !== requestedId &&
        normalize(item.name) !== currentName &&
        normalize(item.type_name) === typeName
      );
    }
    if (!tier.length && category) {
      tier = catalogue.filter(item =>
        String(item.id ?? '').trim() !== requestedId &&
        normalize(item.name) !== currentName &&
        normalize(item.category_name) === category
      );
    }

    const products = tier
      .filter((item, index, list) =>
        list.findIndex(other => String(other.id ?? '').trim() === String(item.id ?? '').trim()) === index
      )
      .slice(0, 8);

    res.json({ products });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/facets', async (req, res) => {
  try {
    const [facets, categoryImages] = await Promise.all([
      getFacets(),
      getCategoryImages(),
    ]);
    res.json({ facets, categoryImages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/images/:id', async (req, res) => {
  try {
    const db = await getDb();
    const result = await db.execute({
      sql: 'SELECT mime, data FROM product_images WHERE id = ?',
      args: [req.params.id],
    });
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Image not found.' });

    const image = Array.isArray(row)
      ? { mime: row[0], data: row[1] }
      : row;

    res.set('Content-Type', image.mime || 'application/octet-stream');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(Buffer.from(image.data));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/products', async (req, res) => {
  try {
    const payload = { ...req.body };
    if (payload.image) {
      payload.image = await saveImageLocallyByProductName(payload.image, payload.name);
    }
    const saved = await createProduct(payload);
    res.status(201).json({ product: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/products/:id', async (req, res) => {
  try {
    await deleteProduct(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


const adminSessions = new Map();
function cookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function requireAdmin(req, res, next) {
  const token = cookies(req).ty_admin_session;
  if (!token || !adminSessions.has(token) || adminSessions.get(token) < Date.now()) {
    return res.status(401).json({ error: 'Please unlock the admin panel again.' });
  }
  next();
}
router.post('/admin/login', (req, res) => {
  if (String(req.body?.pin || '') !== String(process.env.ADMIN_PIN || 'admin1234')) {
    return res.status(401).json({ error: 'Incorrect admin PIN.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + 8 * 60 * 60 * 1000);
  res.setHeader('Set-Cookie', 'ty_admin_session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800' + (process.env.NODE_ENV === 'production' ? '; Secure' : ''));
  res.json({ success: true });
});
router.get('/admin/session', requireAdmin, (req, res) => res.json({ authenticated: true }));
router.post('/admin/logout', (req, res) => {
  const token = cookies(req).ty_admin_session;
  if (token) adminSessions.delete(token);
  res.setHeader('Set-Cookie', 'ty_admin_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ success: true });
});


const customerSessions = new Map();
function isHttpsRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.secure || proto === 'https');
}
function verifySameOrigin(req, res, next) {
  const origin = req.headers.origin;
  if (!origin) return next();
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (expectedHost && originHost !== expectedHost) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
  } catch (_) {
    return res.status(403).json({ error: 'Invalid request origin.' });
  }
  next();
}
function customerFromRequest(req) {
  const token = cookies(req).ty_customer_session;
  const session = token && customerSessions.get(token);
  if (!session || session.expires < Date.now()) return null;
  return session.customerId;
}
function setCustomerCookie(req, res, token, maxAge = 604800) {
  const attrs = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=' + maxAge
    : 'HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAge;
  res.setHeader('Set-Cookie', 'ty_customer_session=' + token + '; ' + attrs);
}
function rowObject(result) {
  const cols=result.columns||[];
  return (result.rows||[]).map(row=>Array.isArray(row)?Object.fromEntries(cols.map((col,i)=>[col,row[i]])):row);
}
function sanitizeAddressFields(body) {
  const address = String(body?.address ?? '').trim().slice(0, 500);
  const city = String(body?.city ?? '').trim().slice(0, 100);
  const pincode = String(body?.pincode ?? '').trim();
  if (pincode && !/^[0-9]{6}$/.test(pincode)) {
    return { error: 'Enter a valid 6-digit PIN code or leave it blank.' };
  }
  return { address, city, pincode };
}
router.post('/customer/register', verifySameOrigin, async (req,res) => {
  try {
    const name=String(req.body?.name||'').trim().slice(0,120), phone=String(req.body?.phone||'').replace(/\D/g,''), email=String(req.body?.email||'').trim().toLowerCase(), password=String(req.body?.password||'');
    if(!name || !/^[6-9]\d{9}$/.test(phone) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length<8) return res.status(400).json({error:'Enter your name, valid 10-digit Indian mobile, email and password (at least 8 characters).'});
    const addr = sanitizeAddressFields(req.body);
    if (addr.error) return res.status(400).json({ error: addr.error });
    const db=await getDb(); const salt=crypto.randomBytes(16).toString('hex'); const hash=crypto.scryptSync(password,salt,64).toString('hex'); const id='C-'+crypto.randomBytes(12).toString('hex');
    await db.execute({sql:'INSERT INTO customers (id,name,phone,email,password_hash,address,city,pincode) VALUES (?,?,?,?,?,?,?,?)',args:[id,name,phone,email,salt+':'+hash,addr.address,addr.city,addr.pincode]});
    const token=crypto.randomBytes(32).toString('hex'); customerSessions.set(token,{customerId:id,expires:Date.now()+7*86400000}); setCustomerCookie(req,res,token);
    res.status(201).json({success:true,customer:{name,phone,email,address:addr.address,city:addr.city,pincode:addr.pincode}});
  } catch(e) { res.status(409).json({error:'This mobile number or email is already registered.'}); }
});
router.post('/customer/login', verifySameOrigin, async (req,res) => {
  try {
    const identifier=String(req.body?.identifier||'').trim().toLowerCase(), password=String(req.body?.password||'');
    const digits = identifier.replace(/\D/g,'');
    const db=await getDb();
    const result = digits.length >= 10 && !identifier.includes('@')
      ? await db.execute({sql:'SELECT id,name,phone,email,address,city,pincode,password_hash FROM customers WHERE phone=? LIMIT 1',args:[digits.slice(-10)]})
      : await db.execute({sql:'SELECT id,name,phone,email,address,city,pincode,password_hash FROM customers WHERE lower(email)=? LIMIT 1',args:[identifier]});
    const customer=rowObject(result)[0]; if(!customer) return res.status(401).json({error:'Invalid login details.'});
    const [salt,stored]=String(customer.password_hash).split(':'); const actual=crypto.scryptSync(password,salt,64).toString('hex');
    if(!stored || !crypto.timingSafeEqual(Buffer.from(stored,'hex'),Buffer.from(actual,'hex'))) return res.status(401).json({error:'Invalid login details.'});
    const token=crypto.randomBytes(32).toString('hex'); customerSessions.set(token,{customerId:customer.id,expires:Date.now()+7*86400000}); setCustomerCookie(req,res,token);
    res.json({success:true,customer:{name:customer.name,phone:customer.phone,email:customer.email,address:customer.address||'',city:customer.city||'',pincode:customer.pincode||''}});
  } catch(e) { res.status(500).json({error:'Unable to sign in.'}); }
});
router.get('/customer/me', async (req,res) => {
  const id=customerFromRequest(req); if(!id) return res.status(401).json({error:'Please sign in.'});
  const db=await getDb(); const result=await db.execute({sql:'SELECT name,phone,email,address,city,pincode FROM customers WHERE id=?',args:[id]}); const customer=rowObject(result)[0];
  if(!customer) return res.status(401).json({error:'Please sign in.'});
  res.set('Cache-Control', 'no-store');
  res.json({customer:{name:customer.name,phone:customer.phone,email:customer.email,address:customer.address||'',city:customer.city||'',pincode:customer.pincode||''}});
});
router.patch('/customer/profile', verifySameOrigin, async (req,res) => {
  const id=customerFromRequest(req); if(!id) return res.status(401).json({error:'Please sign in.'});
  try {
    const name=String(req.body?.name||'').trim().slice(0,120);
    if(!name) return res.status(400).json({error:'Please enter your full name.'});
    const addr = sanitizeAddressFields(req.body);
    if (addr.error) return res.status(400).json({ error: addr.error });
    const db=await getDb();
    await db.execute({sql:'UPDATE customers SET name=?, address=?, city=?, pincode=? WHERE id=?',args:[name,addr.address,addr.city,addr.pincode,id]});
    const result=await db.execute({sql:'SELECT name,phone,email,address,city,pincode FROM customers WHERE id=?',args:[id]});
    const customer=rowObject(result)[0];
    if(!customer) return res.status(401).json({error:'Please sign in.'});
    res.json({success:true,customer:{name:customer.name,phone:customer.phone,email:customer.email,address:customer.address||'',city:customer.city||'',pincode:customer.pincode||''}});
  } catch(e) { res.status(500).json({error:'Unable to save your details right now.'}); }
});
router.post('/customer/logout', verifySameOrigin, (req,res)=>{const token=cookies(req).ty_customer_session;if(token)customerSessions.delete(token);setCustomerCookie(req,res,'',0);res.json({success:true});});
router.get('/customer/orders',async(req,res)=>{
  const id=customerFromRequest(req);if(!id)return res.status(401).json({error:'Please sign in.'});
  const db=await getDb();const result=await db.execute({sql:'SELECT id,items_json,subtotal,shipping,total,payment_method,status,created_at FROM orders WHERE customer_id=? ORDER BY created_at DESC',args:[id]});
  res.json({orders:rowObject(result).map(o=>({...o,items:JSON.parse(o.items_json||'[]')}))});
});
router.get('/admin/orders',requireAdmin,async(req,res)=>{
  try{const db=await getDb();const result=await db.execute('SELECT * FROM orders ORDER BY created_at DESC');res.json({orders:rowObject(result).map(o=>({...o,items:JSON.parse(o.items_json||'[]')}))});}
  catch(e){res.status(500).json({error:e.message});}
});
router.patch('/admin/orders/:id',requireAdmin,async(req,res)=>{
  const status=String(req.body?.status||'');
  if(!['New','Confirmed','Processing','Shipped','Out for Delivery','Delivered','Cancelled'].includes(status))return res.status(400).json({error:'Invalid order status.'});
  const db=await getDb();await db.execute({sql:'UPDATE orders SET status=? WHERE id=?',args:[status,req.params.id]});res.json({success:true});
});

router.post('/orders', verifySameOrigin, async (req, res) => {
  try {
    const b = req.body || {};
    const clean = (value, max = 500) => String(value ?? '').trim().slice(0, max);
    const customerName = clean(b.customerName, 120);
    const phone = clean(b.phone, 20);
    const alternatePhone = clean(b.alternatePhone, 20);
    const email = clean(b.email, 160);
    const streetAddress = clean(b.address, 400);
    const landmark = clean(b.landmark, 150);
    const city = clean(b.city, 100);
    const state = clean(b.state, 100);
    const pincode = clean(b.pincode, 10);
    const deliveryType = clean(b.deliveryType, 40) === 'express' ? 'Express Dispatch (COD)' : 'Regular Delivery (COD)';
    const gstin = clean(b.gstin, 20).toUpperCase();
    const companyName = clean(b.companyName, 150);

    if (!customerName || !phone || !streetAddress || !city || !/^[0-9]{6}$/.test(pincode)) {
      return res.status(400).json({ error: 'Please enter your name, phone, full address, city and valid 6-digit PIN code.' });
    }
    if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) {
      return res.status(400).json({ error: 'Enter a valid 15-character GSTIN or uncheck GST Invoice.' });
    }
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100) return res.status(400).json({ error: 'Your cart is empty or invalid.' });
    const items = b.items.map(item => ({
      name: clean(item.name, 200), brand: clean(item.brand, 100),
      size: clean(item.size, 100), sku: clean(item.sku, 100),
      unitPrice: Math.max(0, Number(item.unitPrice) || 0), qty: Math.max(1, Math.min(999, parseInt(item.qty, 10) || 1))
    }));
    if (items.some(item => !item.name || item.unitPrice <= 0)) return res.status(400).json({ error: 'One or more cart items are invalid.' });

    const addressParts = [streetAddress];
    if (landmark) addressParts.push('Landmark: ' + landmark);
    if (state) addressParts.push(state);
    if (alternatePhone) addressParts.push('Alt Phone: ' + alternatePhone);
    if (gstin) addressParts.push('GSTIN: ' + gstin + (companyName ? ' (' + companyName + ')' : ''));
    const fullAddress = addressParts.join(', ');

    const subtotal = Number(items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0).toFixed(2));
    const shipping = subtotal < 500 ? 50 : 0;
    const total = Number((subtotal + shipping).toFixed(2));
    const id = 'TY-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const db = await getDb();
    await db.execute({
      sql: 'INSERT INTO orders (id,customer_name,phone,email,address,city,pincode,items_json,subtotal,shipping,total,payment_method,status,customer_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      args: [id, customerName, phone, email, fullAddress, city, pincode, JSON.stringify(items), subtotal, shipping, total, deliveryType, 'New', customerFromRequest(req) || '']
    });
    res.status(201).json({ success: true, orderId: id, subtotal, shipping, total, paymentMethod: deliveryType });
  } catch (err) {
    console.error('Order creation failed:', err);
    res.status(500).json({ error: 'Unable to place your order right now. Please try again.' });
  }
});

router.post('/enquiries', async (req, res) => {
  try {
    const b = req.body || {};
    const val = x => String(x ?? '').trim();
    const type = val(b.enquiryType) === 'missing_product' ? 'missing_product' : 'product_quote';
    const name = val(b.productName), customer = val(b.customerName), phone = val(b.customerPhone);
    if (!name || !customer || !phone) return res.status(400).json({ error: 'Product, name and phone are required.' });
    const qty = Math.max(1, Math.min(100000, parseInt(b.quantity, 10) || 1));
    const ref = val(b.referenceUrl);
    if (ref) {
      try { const u = new URL(ref); if (!['http:', 'https:'].includes(u.protocol)) throw new Error(); }
      catch (_) { return res.status(400).json({ error: 'Enter a valid http or https reference URL.' }); }
    }
    const id = 'TYQ-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const db = await getDb();
    await db.execute({
      sql: 'INSERT INTO enquiries (id,enquiry_type,product_id,product_name,brand,variant,quantity,reference_url,customer_name,customer_phone,customer_email,customer_location,message) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      args: [id,type,val(b.productId),name,val(b.brand),val(b.variant),qty,ref,customer,phone,val(b.customerEmail),val(b.customerLocation),val(b.message)]
    });
    let emailSent = false;
    if (process.env.RESEND_API_KEY && process.env.ADMIN_EMAIL && process.env.EMAIL_FROM) {
      const textBody = ['Enquiry: '+id,'Type: '+type,'Product: '+name,'Brand: '+val(b.brand),'Quantity: '+qty,'Customer: '+customer,'Phone: '+phone,'Email: '+val(b.customerEmail),'Location: '+val(b.customerLocation),'Reference URL: '+ref,'Message: '+val(b.message)].join('\n');
      try {
        const mail = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [process.env.ADMIN_EMAIL], subject: 'New ToolYard enquiry ' + id, text: textBody })
        });
        emailSent = mail.ok;
        if (!mail.ok) console.error('Email notification failed:', await mail.text());
      } catch (e) { console.error('Email notification failed:', e.message); }
    }
    res.status(201).json({ success: true, enquiryId: id, emailSent });
  } catch (e) { res.status(500).json({ error: 'Unable to save enquiry right now.' }); }
});
router.get('/admin/enquiries', requireAdmin, async (req, res) => {
  try {
    const db = await getDb();
    const result = await db.execute('SELECT * FROM enquiries ORDER BY created_at DESC');
    const cols = result.columns || [];
    const enquiries = (result.rows || []).map(row => Array.isArray(row) ? Object.fromEntries(cols.map((col,i) => [col,row[i]])) : row);
    res.json({ enquiries });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.patch('/admin/enquiries/:id', requireAdmin, async (req, res) => {
  try {
    const status = String(req.body?.status || 'New');
    if (!['New','In Progress','Quoted','Closed'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    const price = Math.max(0, Number(req.body?.quotedPrice) || 0);
    const note = String(req.body?.adminNote || '').slice(0,4000);
    const db = await getDb();
    await db.execute({ sql: 'UPDATE enquiries SET status=?, quoted_price=?, admin_note=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', args: [status,price,note,req.params.id] });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;