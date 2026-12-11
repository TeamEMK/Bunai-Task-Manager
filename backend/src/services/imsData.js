// ══════════════════════════════════════════════════════
// IMS, COMPUTED FROM THE DATABASE
//
// The IMS used to read a Google Sheet that somebody kept by hand: a column per
// day of stock, and a "max level" per SKU typed in by a planner. The same
// questions can be answered from what Vinculum already syncs into MySQL, so
// this does that instead and the sheet is gone.
//
// Two things the sheet had that the database does not, and how they are met:
//
//   Stock on a past day. ims_inventory only ever holds the latest figure, so
//   there was no answer. ims_inventory_daily now keeps one row per SKU per day,
//   written by each sync. It cannot be backfilled — history starts from the
//   first sync after this shipped, and the dashboard fills in as days pass.
//
//   Max level. Nobody types one any more; it is derived from how fast the SKU
//   actually sells. Average daily sales over a window, times the days of cover
//   the business wants to hold. That makes "33% of max" mean "a third of the
//   cover we intend to carry", which is the question being asked anyway.
//
// Demand is counted NET of returns. A returned unit comes back into stock, so
// treating it as sold would have us reorder against sales that undid themselves.
// ══════════════════════════════════════════════════════
const { db } = require('../db/pool');
const { AsyncLocalStorage } = require('async_hooks');

// Which channel's sales the screens are measured on: Myntra, Shopify, or both.
// Stock is never split - it is the two warehouses together whichever is
// chosen, because either channel can be sent from either one. The screens
// call the handlers with fixed arguments, so the choice travels beside the
// call (a request header, set by the bridge) rather than inside it.
//
// The order's source is enough to tell them apart: Shopify's orders come from
// the store itself, and every other order on file is Myntra (its own account
// and the two Unicommerce PPMP ones).
const CHANNELS = ['myntra', 'shopify'];
// The sales window travels the same way: the last 45 days (the default), the
// last 30, or this month so far. Month to date ends at the last order on file
// and starts on the 1st of that month.
// A custom window is two dates, both included: the sales are counted from the first to the second.
const WINDOWS = ['7', '10', '30', '90', 'mtd', 'custom'];
const channelCtx = new AsyncLocalStorage();
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const withChannel = (ch, fn, win, range) => {
  const custom = win === 'custom' && range && YMD.test(range.from || '') && YMD.test(range.to || '') && range.from <= range.to;
  return channelCtx.run({
    channel: CHANNELS.includes(ch) ? ch : '',
    window: custom ? 'custom' : (win !== 'custom' && WINDOWS.includes(win) ? win : ''),
    from: custom ? range.from : '', to: custom ? range.to : '',
  }, fn);
};
const ctxChannel = () => (channelCtx.getStore() || {}).channel || '';
function windowDaysFor(clock) {
  const store = channelCtx.getStore() || {};
  const w = store.window || '';
  if (w === 'custom') return Math.min(365, Math.max(1, Math.round((Date.parse(store.to + 'T00:00:00Z') - Date.parse(store.from + 'T00:00:00Z')) / 86400000) + 1));
  if (['7', '10', '30', '90'].includes(w)) return Number(w);
  if (w === 'mtd') return Math.max(1, Number(String(clock.anchor).slice(8, 10)) || 1);
  return AVG_WINDOW_DAYS;
}
function chan(alias) {
  const c = ctxChannel();
  if (c === 'shopify') return ` AND ${alias}.source = 'shopify'`;
  if (c === 'myntra') return ` AND ${alias}.source <> 'shopify'`;
  return '';
}

// How far back to measure the selling rate. Long enough to survive a quiet
// week, short enough to notice a product going out of fashion.
const AVG_WINDOW_DAYS = Number(process.env.IMS_AVG_WINDOW_DAYS) || 45;
// How many days of stock to aim to hold. This is the number that turns a
// selling rate into a target, and the one worth arguing about.
const COVER_DAYS = Number(process.env.IMS_COVER_DAYS) || 30;

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

// ── The one query everything else is built on ─────────
// Per SKU: what it is, what is on hand, how fast it sells, and therefore what
// it should be carrying and how short of that it is.
// Everything dated is anchored to the database, never to this process's clock:
// the two disagreed by a day across a timezone and the dashboard came back with
// no dates at all.
//
// The window ends at the last order on file, not at today. When a sync has not
// run for three weeks, measuring "the last 45 days" from today counts twenty of
// them as days nobody bought anything, which halves every selling rate and
// quietly turns real shortages into comfortable-looking stock.
// The last order on file is read from the three order tables directly, each
// by its date index. Asking the ims_orders view built the whole deduplicated
// union first - three seconds on every screen, for one date.
const LAST_ORDER = `GREATEST(
  COALESCE((SELECT MAX(order_date) FROM sfy_orders), '1970-01-01'),
  COALESCE((SELECT MAX(order_date) + INTERVAL 330 MINUTE FROM uni_orders), '1970-01-01'),
  COALESCE((SELECT MAX(order_date) FROM vin_orders), '1970-01-01'))`;

// Worked-out figures, kept for two minutes. Every screen starts from skuBase,
// and Top Products asked for it twice in one call; switching tabs asked again.
// The orders behind it change eight times a day, not between two clicks.
const CACHE_MS = 2 * 60 * 1000;
const cache = new Map();
async function remember(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return value;
}

async function dataClock() {
  const clock = await remember('clock', dataClockFresh);
  // A custom window ends on the date chosen, not on the last order on file.
  const store = channelCtx.getStore() || {};
  return store.window === 'custom' ? { ...clock, anchor: store.to } : clock;
}
async function dataClockFresh() {
  const r = await db.one(
    `SELECT CURDATE() today,
            DATE(${LAST_ORDER}) last_order,
            DATEDIFF(CURDATE(), DATE(${LAST_ORDER})) stale_days`);
  const today = r && r.today ? ymd(new Date(r.today)) : ymd(new Date());
  const anchor = r && r.last_order ? ymd(new Date(r.last_order)) : today;
  return { today, anchor, staleDays: Math.max(0, Number(r && r.stale_days) || 0) };
}

async function skuBase({ windowDays = null, coverDays = COVER_DAYS, clock = null } = {}) {
  const ck = clock || await dataClock();
  const w = Math.max(1, Math.min(365, Math.round(windowDays == null ? windowDaysFor(ck) : windowDays)));
  const c = Math.max(1, Math.min(365, Math.round(coverDays)));
  return remember(['base', ctxChannel() || 'all', w, c, ck.anchor].join('|'),
    () => skuBaseFresh(w, c, ck));
}

async function skuBaseFresh(w, c, ck) {

  // A SKU can sell without being in the master list, and can sit in stock
  // without either. Starting from ims_skus alone dropped those, and a missing
  // row reads as "nothing to order", which is the wrong way to be wrong.
  //
  // But only the SKUs that sold in the window are added from the orders, not
  // every SKU ever sold: one with no stock, no catalogue entry and no sale in
  // the window has nothing to order either way. Reading DISTINCT sku over the
  // whole 580,000-line history took seven of the fourteen seconds.
  const rows = await db.rows(
    `WITH sold AS (SELECT it.sku, SUM(it.order_qty) qty
                     FROM ims_order_items it
                    WHERE LOWER(it.status) <> 'cancelled'
                      AND it.order_date >= DATE_SUB(?, INTERVAL ${w - 1} DAY)
                      AND it.order_date <  DATE_ADD(?, INTERVAL 1 DAY)${chan('it')}
                      AND it.sku <> ''
                    GROUP BY it.sku)
     SELECT u.sku,
            COALESCE(NULLIF(s.description,''), u.sku)        AS product_name,
            COALESCE(inv.qty, 0)                             AS today_stock,
            COALESCE(sold.qty, 0)                            AS sold_qty,
            COALESCE(ret.qty, 0)                             AS returned_qty
       -- Only SKUs that hold stock or sold in the window. The catalogue has 27,000 items, almost all of
       -- them never stocked (and 42 are Shopify product-variant ID codes): listing them all made
       -- "Critical SKUs" read 25,881 and buried the ones that matter.
       FROM (SELECT sku FROM ims_inventory WHERE qty > 0
             UNION SELECT sku FROM sold) u
       LEFT JOIN ims_skus s ON s.sku = u.sku
       LEFT JOIN (SELECT sku, SUM(qty) qty FROM ims_inventory GROUP BY sku) inv
              ON inv.sku = u.sku
       LEFT JOIN sold ON sold.sku = u.sku
       LEFT JOIN (SELECT ri.sku, SUM(ri.return_qty) qty
                    FROM ims_return_items ri
                    JOIN ims_returns rr ON rr.return_no = ri.return_no
                    JOIN ims_orders o   ON o.order_id = rr.eretail_order_no
                   WHERE o.order_date >= DATE_SUB(?, INTERVAL ${w - 1} DAY)
                     AND o.order_date <  DATE_ADD(?, INTERVAL 1 DAY)${chan('o')}
                   GROUP BY ri.sku) ret
              ON ret.sku = u.sku`,
    [ck.anchor, ck.anchor, ck.anchor, ck.anchor]);

  return rows.map((r) => {
    const netSold = Math.max(0, num(r.sold_qty) - num(r.returned_qty));
    const avgDaily = netSold / w;
    // Anything that sells at all should carry at least one unit, or a slow
    // mover rounds to a target of zero and never appears as short.
    const maxLevel = netSold > 0 ? Math.max(1, Math.ceil(avgDaily * c)) : 0;
    const todayStock = num(r.today_stock);
    return {
      sku: r.sku,
      productName: r.product_name,
      todayStock,
      soldQty: num(r.sold_qty),
      returnedQty: num(r.returned_qty),
      netSold,
      avgDaily: Math.round(avgDaily * 100) / 100,
      maxLevel,
      // Percent of the cover we mean to hold. Undefined for something that has
      // not sold at all — it has no rate, so it is not "0% of" anything.
      pct: maxLevel > 0 ? Math.round((todayStock / maxLevel) * 100) : null,
      toBeOrder: Math.max(0, maxLevel - todayStock),
      windowDays: w,
      coverDays: c,
      measuredTo: ck.anchor,
      // Kept for the screens that still print these two columns. The cover is
      // now one number rather than a lead time plus a safety factor.
      leadTime: '',
      safetyFactor: '',
    };
  });
}

// ── Dashboard ─────────────────────────────────────────
// The sheet had a column per date. ims_inventory_daily has a row per date, and
// today's live figure is folded in so the newest point is never missing just
// because a sync has not run since midnight.
async function getDashboardData(fromStr, toStr) {
  try {
    const clock = await dataClock();
    const today = clock.today;
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(fromStr || '')) ? fromStr : today;
    const to   = /^\d{4}-\d{2}-\d{2}$/.test(String(toStr || '')) ? toStr : today;

    // 7D / 14D / 30D / 90D used to change nothing but which history columns were
    // asked for, so every one of them produced identical counters and the
    // control looked broken. The length of the chosen range is now the window
    // the selling rate is measured over, which is what picking it implies.
    //
    // The length, not the literal dates: orders stop at the last sync, so a
    // range running past it would measure days on which nothing could have been
    // bought. Seven days means the seven up to the last order on file.
    const spanDays = Math.max(1, Math.min(365,
      Math.round((new Date(to) - new Date(from)) / 86400000) + 1));
    const base = await skuBase({ clock, windowDays: spanDays });
    const byS = new Map(base.map(r => [r.sku, r]));

    const hist = await db.rows(
      `SELECT DATE_FORMAT(day, '%Y-%m-%d') d, sku, SUM(qty) qty
         FROM ims_inventory_daily
        WHERE day >= ? AND day <= ?
        GROUP BY day, sku`, [from, to]).catch(() => []);

    const dates = [...new Set(hist.map(h => h.d))].sort();
    if (to >= today && !dates.includes(today)) dates.push(today);
    // The screen bands the latest date it is given. Handing it none - which is
    // what a range entirely before history started produces - leaves every
    // counter reading zero, as though nothing were in stock at all. Today's live
    // figure is the truthful thing to show there, and the note below says that
    // is what it is.
    const usedLiveFallback = dates.length === 0;
    if (usedLiveFallback) dates.push(today);

    const stock = new Map();
    for (const h of hist) {
      if (!stock.has(h.sku)) stock.set(h.sku, {});
      stock.get(h.sku)[h.d] = num(h.qty);
    }

    const skus = base.map((r) => {
      const byDate = stock.get(r.sku) || {};
      const stockByDate = {};
      for (const d of dates) {
        stockByDate[d] = (d === today && byDate[d] === undefined) ? r.todayStock : num(byDate[d]);
      }
      return {
        sku: r.sku,
        productName: r.productName,
        maxLevel: r.maxLevel,
        todayStock: r.todayStock,
        pct: r.pct,
        stockByDate,
      };
    });

    return {
      success: true,
      dates,
      skus,
      // Said plainly, because an empty chart for last week is a fact about the
      // data and not a fault the reader should go looking for.
      historyFrom: hist.length ? dates[0] : null,
      liveOnly: usedLiveFallback,
      note: hist.length ? null
        : `No stock history yet for ${from} to ${to}, so the figures below are today's live stock (${today}). History is recorded from each Vinculum sync and cannot be filled in backwards, so these dates will populate as the days pass.`,
      basis: {
        windowDays: spanDays, coverDays: COVER_DAYS,
        measuredTo: clock.anchor, staleDays: clock.staleDays,
        staleNote: clock.staleDays > 2
          ? `Orders were last synced ${clock.staleDays} days ago, so selling rates are measured to ${clock.anchor} rather than today.`
          : null,
      },
    };
  } catch (e) { return { success: false, error: e.message }; }
}

// ── To be ordered ─────────────────────────────────────
async function getToBeOrderData() {
  try {
    const base = await skuBase();
    const orders = base
      .filter(r => r.toBeOrder > 0)
      .sort((a, b) => b.toBeOrder - a.toBeOrder)
      .map(r => ({
        sku: r.sku,
        productName: r.productName,
        leadTime: r.leadTime,
        safetyFactor: r.safetyFactor,
        todayStock: r.todayStock,
        toBeOrder: r.toBeOrder,
        maxLevel: r.maxLevel,
        avgDaily: r.avgDaily,
      }));
    return { success: true, orders, basis: { windowDays: windowDaysFor(await dataClock()), coverDays: COVER_DAYS } };
  } catch (e) { return { success: false, error: e.message }; }
}

// ── Sales rank ────────────────────────────────────────
// One row per SKU with what it sold in the window, its sizes, and what it is
// short of. Sizes come from the SKU string, the same reading used on the Stock
// page, so a product's sizes group the same way in both places.
async function getSalesRankData(fromStr, toStr) {
  try {
    const ranged = /^\d{4}-\d{2}-\d{2}$/.test(String(fromStr || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(toStr || ''));
    // Without an explicit range this counted back from today while every other
    // part of the IMS counts back from the last order on file. With the sync 20
    // days behind that quietly dropped 65 SKUs and 642 units from this tab
    // alone, so Sales Rank and To Be Order meant different things by "the last
    // 45 days" while both called it that.
    const clock = ranged ? null : await dataClock();
    const where = ranged
      // An explicit range is taken literally, both ends included.
      ? 'it.order_date >= ? AND it.order_date < DATE_ADD(?, INTERVAL 1 DAY)'
      // The default is the window ending at the last order, matching skuBase.
      : `it.order_date >= DATE_SUB(?, INTERVAL ${windowDaysFor(clock) - 1} DAY)
         AND it.order_date < DATE_ADD(?, INTERVAL 1 DAY)`;
    const args = ranged ? [fromStr, toStr] : [clock.anchor, clock.anchor];

    const sold = await db.rows(
      `SELECT it.sku,
              COALESCE(NULLIF(MAX(it.sku_name),''), it.sku) sku_name,
              SUM(it.order_qty) qty,
              ROUND(AVG(NULLIF(it.unit_price,0)), 2) avg_price,
              ROUND(SUM(it.order_qty * it.unit_price)) value
         FROM ims_order_items it
        WHERE LOWER(it.status) <> 'cancelled' AND ${where}${chan('it')}
        GROUP BY it.sku`, args);

    const base = new Map((await skuBase()).map(r => [r.sku, r]));
    const skuGroup = require('./skuGroup');

    // Group the sizes under the style they belong to, so a row can show which
    // sizes carried the sales rather than just a total.
    const sizesByStyle = new Map();
    for (const s of sold) {
      const style = skuGroup.styleKey(s.sku);
      if (!sizesByStyle.has(style)) sizesByStyle.set(style, []);
      // The size pills read `count`; `qty` is kept because other callers use it.
      const q = num(s.qty);
      sizesByStyle.get(style).push({ sku: s.sku, size: skuGroup.splitSize(s.sku).size || '-', count: q, qty: q });
    }

    // Sale price and cost from Sampling, by style, as the SKU popup has them.
    const sampling = new Map();
    try {
      for (const x of await db.rows('SELECT style_id, price_website, final_costing, costing_vendor, costing_us FROM sample_styles')) {
        sampling.set(sampleKey(x.style_id), { price: num(x.price_website), cost: num(x.final_costing) || num(x.costing_vendor) || num(x.costing_us) });
      }
    } catch (_) { /* no Sampling table */ }

    const items = sold.map((s) => {
      const b = base.get(s.sku);
      const sp = sampling.get(sampleKey(skuGroup.styleKey(s.sku)));
      return {
        sku: s.sku,
        productName: b ? b.productName : (s.sku_name || s.sku),
        totalSales: num(s.qty),
        sizes: (sizesByStyle.get(skuGroup.styleKey(s.sku)) || []).sort((a, b2) => b2.qty - a.qty),
        salePrice: (sp && sp.price) || num(s.avg_price),
        value: num(s.value),
        mrp: 0,
        cost: (sp && sp.cost) || 0,
        todayStock: b ? b.todayStock : null,
        leadTime: '',
        safetyFactor: '',
        toBeOrder: b ? b.toBeOrder : 0,
        maxLevel: b ? b.maxLevel : 0,
      };
    });
    items.sort((a, b) => b.totalSales - a.totalSales);
    return { success: true, items };
  } catch (e) { return { success: false, error: e.message }; }
}

// ── One product's sizes ───────────────────────────────
// Sampling's key for a style: "BUNA-IH 106" and "BUNA-IH-106" are the same one.
const sampleKey = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// A style's sale price and cost. See getSKUSalesData.
async function stylePrices(style, members) {
  let salePrice = 0, cost = 0;
  try {
    const key = sampleKey(style);
    const styles = await db.rows('SELECT style_id, price_website, final_costing, costing_vendor, costing_us FROM sample_styles');
    const hit = styles.find(x => sampleKey(x.style_id) === key);
    if (hit) {
      salePrice = num(hit.price_website);
      cost = num(hit.final_costing) || num(hit.costing_vendor) || num(hit.costing_us);
    }
  } catch (_) { /* no Sampling table: prices stay blank */ }
  if (!salePrice && members.length) {
    try {
      const m = members[0];
      const p = await db.one(
        `SELECT AVG(NULLIF(it.unit_price, 0)) avg_price FROM ims_order_items it
          WHERE LOWER(it.status) <> 'cancelled' AND it.sku IN (${members.map(() => '?').join(',')})
            AND it.order_date >= DATE_SUB(?, INTERVAL ${m.windowDays - 1} DAY) AND it.order_date < DATE_ADD(?, INTERVAL 1 DAY)`,
        [...members.map(x => x.sku), m.measuredTo, m.measuredTo]);
      salePrice = Math.round(num(p && p.avg_price));
    } catch (_) { /* leave it blank */ }
  }
  return { salePrice, cost };
}

// What the style's orders in the window were really worth, in rupees. A Shopify coupon sits on the order,
// not on its lines, so the order's discount is shared out over its lines by their price (never more than
// the order's own total), then taken off. Other channels' prices are already what was charged.
async function styleSaleValue(members) {
  if (!members.length) return 0;
  const m = members[0];
  try {
    // Two small steps, not one big join: the style's own lines first, then the discount of just the
    // Shopify orders among them. (One join over every Shopify order took twenty seconds.)
    const lines = await db.rows(
      `SELECT it.source, it.order_id, it.unit_price, it.order_qty, it.discount_amt
         FROM ims_order_items it
        WHERE LOWER(it.status) <> 'cancelled' AND it.sku IN (${members.map(() => '?').join(',')})
          AND it.order_date >= DATE_SUB(?, INTERVAL ${m.windowDays - 1} DAY) AND it.order_date < DATE_ADD(?, INTERVAL 1 DAY)${chan('it')}`,
      [...members.map(x => x.sku), m.measuredTo, m.measuredTo]);
    const orderNos = [...new Set(lines.filter(l => l.source === 'shopify').map(l => l.order_id))];
    const disc = new Map();
    for (let k = 0; k < orderNos.length; k += 500) {
      const part = orderNos.slice(k, k + 500);
      const ph = part.map(() => '?').join(',');
      const rows = await db.rows(
        `SELECT o.order_no, o.discount_amount, g.gross FROM sfy_orders o
           JOIN (SELECT order_no, SUM(unit_price * order_qty) gross FROM sfy_order_items WHERE order_no IN (${ph}) GROUP BY order_no) g ON g.order_no = o.order_no
          WHERE o.order_no IN (${ph})`, [...part, ...part]);
      rows.forEach(r => disc.set(r.order_no, { off: num(r.discount_amount), gross: num(r.gross) }));
    }
    let total = 0;
    for (const l of lines) {
      let v = num(l.unit_price) * num(l.order_qty);
      if (l.source === 'shopify') {
        v -= num(l.discount_amt);
        const d = disc.get(l.order_id);
        if (d && d.gross > 0) v -= Math.min(d.off, d.gross) * (num(l.unit_price) * num(l.order_qty)) / d.gross;
      }
      total += v;
    }
    return Math.round(total);
  } catch (_) { return 0; }
}

async function getSKUSalesData(masterSku, productName) {
  try {
    const skuGroup = require('./skuGroup');
    const style = skuGroup.styleKey(String(masterSku || ''));
    const base = await skuBase();
    const members = base.filter(r => skuGroup.styleKey(r.sku) === style);
    if (!members.length) {
      return { success: true, sizes: [], days: windowDaysFor(await dataClock()), productName: productName || masterSku, dateColFound: false };
    }
    // The prices: what the style sells for on the website and what it costs, from
    // Sampling (its website price; its final costing, else the vendor's, else the
    // internal one). A style with no Sampling entry falls back to the average the
    // orders in the window were actually placed at, and shows no cost.
    const [{ salePrice, cost }, saleValue] = await Promise.all([stylePrices(style, members), styleSaleValue(members)]);

    // The size popup reads totalSales, imsStock, imsSku, salePrice and cost; it was
    // sent sold, stock and sku only, so Total Sales read zero and the stock, price
    // and cost came up blank. Both spellings go out. A SKU written without a size
    // (BUNA-IH-106 itself, which orders arrive under) is its own row, "No size".
    const sizes = members.map(r => ({
      sku: r.sku, imsSku: r.sku,
      size: skuGroup.splitSize(r.sku).size || 'No size',
      sold: r.netSold, totalSales: r.netSold,
      stock: r.todayStock, imsStock: r.todayStock,
      maxLevel: r.maxLevel,
      toBeOrder: r.toBeOrder,
      pct: r.pct,
      salePrice, cost, saleValue,
      leadTime: '', safetyFactor: '',
    })).sort((a, b) => b.sold - a.sold);

    return {
      success: true,
      sizes,
      days: windowDaysFor(await dataClock()),
      productName: productName || members[0].productName,
      dateColFound: true,
    };
  } catch (e) { return { success: false, error: e.message }; }
}

// ── Top products ──────────────────────────────────────
// Products, not SKUs: every size of one style on one line.
async function getTopProductsData(fromStr, toStr) {
  try {
    const rank = await getSalesRankData(fromStr, toStr);
    if (!rank.success) return rank;
    const skuGroup = require('./skuGroup');

    // The three top-product tabs read this shape closely: each product carries
    // its SKUs as objects, and each of those has to have its own order point.
    // Sending bare SKU strings left `sku.orderPoint` undefined, every comparison
    // came out NaN, and all three tabs reported nothing to order at all.
    //
    // Order point is what the screen itself defines it as — safety stock plus
    // average daily sale times lead time. There is no separate safety stock or
    // lead time in this data, so the cover period plays the part of the lead
    // time and safety stock is zero, which makes the order point exactly the
    // max level the rest of the IMS uses. One number, named twice.
    const base = new Map((await skuBase()).map(r => [r.sku, r]));

    const byStyle = new Map();
    for (const it of rank.items) {
      const key = skuGroup.styleKey(it.sku);
      if (!byStyle.has(key)) {
        byStyle.set(key, {
          sku: key,
          productName: skuGroup.cleanName(it.productName) || key,
          totalSales: 0, value: 0,
          totalStock: 0, totalMaxLevel: 0, totalOrderPoint: 0,
          totalAvgDailySales: 0, totalToBeOrder: 0,
          orderedDone: 0, orderedPending: 0,
          skus: [],
        });
      }
      const b = base.get(it.sku);
      const stock = b ? b.todayStock : num(it.todayStock);
      const maxLevel = b ? b.maxLevel : num(it.maxLevel);
      const avgDaily = b ? b.avgDaily : 0;
      const toBeOrder = Math.max(0, maxLevel - stock);

      const g = byStyle.get(key);
      g.totalSales += num(it.totalSales);
      g.value += num(it.value);
      g.totalStock += stock;
      g.totalMaxLevel += maxLevel;
      g.totalOrderPoint += maxLevel;
      g.totalAvgDailySales += avgDaily;
      g.totalToBeOrder += toBeOrder;
      g.skus.push({
        sku: it.sku,
        size: skuGroup.splitSize(it.sku).size || '-',
        todayStock: stock,
        safetyStock: 0,
        leadTime: COVER_DAYS,
        avgDailySales: avgDaily,
        orderPoint: maxLevel,
        maxLevel,
        toBeOrder,
        totalSales: num(it.totalSales),
      });
    }

    const products = [...byStyle.values()].map((g) => ({
      ...g,
      totalAvgDailySales: Math.round(g.totalAvgDailySales * 100) / 100,
      // Nothing here tracks a purchase order that has been placed but not
      // received, so the raw need and the adjusted need are the same number.
      rawTotalToBeOrder: g.totalToBeOrder,
      anyBelowOrderPoint: g.skus.some(s => s.orderPoint > 0 && s.todayStock < s.orderPoint),
      anyNearMaxAlert: g.skus.some(s => s.maxLevel > 0 && s.todayStock > s.maxLevel),
      skuCount: g.skus.length,
      // Kept under their old names for the parts of the screen that still read
      // a product-level stock or shortfall.
      todayStock: g.totalStock,
      maxLevel: g.totalMaxLevel,
      toBeOrder: g.totalToBeOrder,
      pct: g.totalMaxLevel > 0 ? Math.round(g.totalStock / g.totalMaxLevel * 100) : null,
    })).sort((a, b) => b.totalSales - a.totalSales);

    return { success: true, products, basis: { windowDays: windowDaysFor(await dataClock()), coverDays: COVER_DAYS } };
  } catch (e) { return { success: false, error: e.message }; }
}

// ── Net sales: which product, and which size of it, sold most ──
// The question the client asks of this screen: in the last N days (or between two dates), which products sold
// the most pieces, minus what came back, and of each, which size. One line per style with the sizes inside.
// Sold is what was ordered and not cancelled; Returned is what came back of those orders; Net is the difference.
async function getNetSalesData() {
  try {
    const skuGroup = require('./skuGroup');
    const clock = await dataClock();
    const w = windowDaysFor(clock);
    const base = await skuBase();
    const sizeRank = (z) => { const i = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL', '6XL', 'FREE', 'ONESIZE'].indexOf(String(z || '').toUpperCase()); return i < 0 ? 999 : i; };
    const by = new Map();
    for (const r of base) {
      if (!(r.soldQty > 0) && !(r.returnedQty > 0)) continue;
      const style = skuGroup.styleKey(r.sku);
      if (!by.has(style)) by.set(style, { style, productName: String(r.productName || '').replace(/\s*-\s*[A-Z0-9]{1,5}$/i, ''), sold: 0, returned: 0, net: 0, stock: 0, order: 0, sizes: [] });
      const g = by.get(style);
      g.sold += r.soldQty; g.returned += r.returnedQty; g.net += r.netSold; g.stock += r.todayStock; g.order += r.toBeOrder;
      g.sizes.push({ sku: r.sku, size: skuGroup.splitSize(r.sku).size || 'No size', sold: r.soldQty, returned: r.returnedQty, net: r.netSold, stock: r.todayStock, target: r.maxLevel, order: r.toBeOrder });
    }
    const products = [...by.values()].map(g => ({ ...g, sizes: g.sizes.sort((a, b) => b.net - a.net || sizeRank(a.size) - sizeRank(b.size)) }))
      .sort((a, b) => b.net - a.net || b.sold - a.sold || a.style.localeCompare(b.style));
    const from = new Date(Date.parse(clock.anchor + 'T00:00:00Z') - (w - 1) * 86400000).toISOString().slice(0, 10);
    return { success: true, products, basis: { windowDays: w, from, to: clock.anchor, coverDays: COVER_DAYS }, totals: {
      order: products.reduce((t, p) => t + p.order, 0),
      sold: products.reduce((t, p) => t + p.sold, 0), returned: products.reduce((t, p) => t + p.returned, 0), net: products.reduce((t, p) => t + p.net, 0) } };
  } catch (e) { return { success: false, error: e.message }; }
}

module.exports = {
  skuBase,
  withChannel,
  getDashboardData,
  getToBeOrderData,
  getSalesRankData,
  getSKUSalesData,
  getTopProductsData,
  getNetSalesData,
  AVG_WINDOW_DAYS,
  COVER_DAYS,
};
