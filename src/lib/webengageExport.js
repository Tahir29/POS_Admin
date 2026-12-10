// src/lib/webengageExport.js
//
// The admin's records rebuilt as the WebEngage events lucira-pos sends for
// the same moments: same event names, user id, time format and eventData
// field names as lucira-pos's lib/analytics/webengageEvents.js +
// webengageServer.js. Read-only; nothing here sends anything to WebEngage.
//
//   productView         recentlyViewed_POS items + views archived in adminChangeLog
//   addToWishlist       wishlist_POS items
//   removeFromWishlist  adminChangeLog wishlist_removed
//   addToCart           adminChangeLog cart_started / cart_item_added
//   removeFromCart      adminChangeLog cart_item_removed (the POS sends none on a cart clear)
//   purchase            buyerPurchases_POS invoices and orders (LIVE)
//   POS_Event           walk-ins from OrnaVerse (event_type walkin_recorded)
//
// Not stored anywhere the admin can read, so never in here: productImpression,
// productClick, viewCart, begin_checkout, add_shipping_info, add_payment_info,
// Payment failure, promoClick, login, logout, signup.
//
// Fields the POS fills from Shopify at send time (product/variant ids, URLs,
// images) or from live pricing (view/wishlist price, category names) are
// included only when the admin's record already has them.

import { COLLECTIONS } from './mongo';
import { LIVE_PURCHASES } from './live';
import { ornaverseCall } from './ornaverse';
import { getLiveCustomers, isLiveRecord } from './liveCustomers';
import { getStoreNames, storeName } from './stores';
import { mobileKey } from './format';
import { billTime, billDateRange } from './sales';

const CURRENCY = 'INR';
const BRAND = 'LuciraJewelry';
const BRAND_FULL = 'Lucira Jewelry';
const SOURCE = 'POS';
const VISIT_PAGE = 5000;
const VISIT_MAX_PAGES = 20;

// ── formatting (mirrors lucira-pos's webengageDates.js / phoneFormat.js) ──

const pad = (n) => String(n).padStart(2, '0');
const ist = (date) => {
  const d = new Date(new Date(date).getTime() + 5.5 * 60 * 60 * 1000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
};
export const webEngageTime = (date) => {
  const p = ist(date);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}+0530`;
};
const eventDate12h = (date) => { const p = ist(date); return `${pad(p.d)}/${pad(p.mo)}/${p.y}`; };
const eventTime12h = (date) => {
  const p = ist(date);
  return `${pad(p.h % 12 || 12)}:${pad(p.mi)} ${p.h >= 12 ? 'PM' : 'AM'}`;
};

/** 10-digit key -> "+91XXXXXXXXXX" (Indian mobiles only, as the POS sends). */
const toUserId = (key) => (key && /^[6-9]\d{9}$/.test(key) ? `+91${key}` : null);

const clean = (v) => {
  if (v == null) return undefined;
  const t = String(v).trim();
  return t && t.toUpperCase() !== 'NA' ? t : undefined;
};
const toPurity = (karat) => {
  const t = clean(karat);
  if (!t) return undefined;
  return /^\d+$/.test(t) && Number(t) <= 24 ? `${t}KT` : t;
};
const money = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Math.round(Number(v) * 100) / 100);
const publicUrl = (v) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : undefined);

/** Drops empty values, like the POS's stripEmpty before sending. */
function stripEmpty(value) {
  if (Array.isArray(value)) return value.map(stripEmpty).filter((v) => v !== undefined);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined || v === null || v === '') continue;
      const c = stripEmpty(v);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return value;
}

// Change-log entries written before items were stored carry only text:
// "3 items: A, B, C" (cart started/cleared) or "Name × 2" (one item).
function itemsFromDetail(entry) {
  if (Array.isArray(entry.items) && entry.items.length) return entry.items;
  const detail = String(entry.detail ?? '');
  const list = detail.match(/^\d+ items?: (.*)$/);
  if (list) return list[1].split(', ').filter(Boolean).map((name) => ({ name, qty: 1, price: null }));
  const one = detail.match(/^(.*) × (\d+)$/);
  if (one) return [{ name: one[1], qty: Number(one[2]), price: entry.amount ?? null }];
  return detail ? [{ name: detail, qty: 1, price: entry.amount ?? null }] : [];
}

// ── eventData builders (field names as lucira-pos's webengageEvents.js) ──

const productViewData = (item) => ({
  productName: item.item_name ?? undefined,
  sku: item.item_code ?? undefined,
  purity: toPurity(item.karat_code),
  thumbnailImage: publicUrl(item.image) ?? publicUrl(item.image_url) ?? publicUrl(item.image_1),
  currency: CURRENCY,
  quantity: 1,
});

const wishlistData = ({ name, sku, image }) => ({
  sku: sku ?? undefined,
  productName: name ?? undefined,
  brand: BRAND,
  quantity: 1,
  thumbnailImage: publicUrl(image),
  currency: CURRENCY,
});

const addToCartData = (i) => {
  const price = money(i.price);
  return {
    productName: i.name,
    sku: i.sku ?? undefined,
    productType: clean(i.productType),
    subCategory: clean(i.subCategory),
    purity: toPurity(i.purity),
    thumbnailImage: publicUrl(i.image),
    productId: i.productId ?? undefined,
    variantId: i.variantId ?? undefined,
    productUrl: i.productUrl ?? undefined,
    image: publicUrl(i.image),
    price: price !== undefined ? String(price) : undefined,
    offerPrice: price,
    quantity: Number(i.qty) || 1,
  };
};

const removeFromCartData = (i) => {
  const price = money(i.price);
  return {
    productId: i.productId ?? undefined,
    sku: i.sku ?? undefined,
    variantId: i.variantId ?? undefined,
    productName: i.name,
    productType: clean(i.productType),
    category: clean(i.productType),
    sub_category: clean(i.subCategory),
    price: price !== undefined ? String(price) : undefined,
    offerPrice: price !== undefined ? String(price) : undefined,
    quantity: String(Number(i.qty) || 1),
    thumbnail_image: publicUrl(i.image),
  };
};

const purchaseData = (p) => {
  const codes = (p.promotions ?? []).map((x) => x.code).filter(Boolean);
  return {
    currency: CURRENCY,
    value: money(p.totalAmount),
    shipping: 0,
    affiliation: BRAND_FULL,
    transaction_id: p.transactionId != null ? String(p.transactionId) : undefined,
    coupon: codes.length ? codes.join(',') : 'NA',
    items: (p.items ?? []).map((it, index) => ({
      item_name: it.item_name,
      item_variant: it.item_karat ?? '',
      item_brand: BRAND_FULL,
      item_category: '',
      price: money(it.price) ?? 0,
      quantity: Number(it.quantity) || 1,
      category: it.item_category,
      index,
    })),
  };
};

// POS_Event attributes go out snake_cased with event_type/event_date* added
// (lucira-pos webengageServer.js shapeEventData/cleanDeep).
const walkInData = (v, at, userId, names) => ({
  event_type: 'walkin_recorded',
  event_datetime: `${eventDate12h(at)} ${eventTime12h(at)}`,
  event_date: eventDate12h(at),
  event_time: eventTime12h(at),
  timestamp: new Date(at).toISOString(),
  customer_mobile: userId,
  customer_name: v.customer_name?.trim() || undefined,
  store_id: v.company_id ?? undefined,
  store_name: names.get(v.company_id) ?? v.mailing_name ?? v.company_name ?? undefined,
  utm_source: 'pos',
});

// ── sources ──

async function walkInVisits(from) {
  const all = [];
  for (let page = 0; page < VISIT_MAX_PAGES; page += 1) {
    const data = await ornaverseCall('Services/CRM/CustomerVisits/List', { Skip: page * VISIT_PAGE, Take: VISIT_PAGE, Sort: ['date DESC'] });
    const rows = data?.Entities ?? [];
    all.push(...rows);
    // Newest first: stop once a page reaches back past the range, or runs out.
    if (rows.length < VISIT_PAGE || (from && new Date(rows[rows.length - 1].date) < from)) break;
  }
  return all;
}

/**
 * @param {import('mongodb').Db} db
 * @param {{ from?: Date|null, to?: Date|null }} range  null = no bound (all time)
 * @returns {Promise<{ events: object[], skipped: number, walkInsLoaded: boolean }>}
 *   events: { userId, eventName, eventTime, eventData, customerName, store }
 *   newest first. `skipped`: records with no Indian mobile to use as userId.
 */
export async function buildWebEngageEvents(db, { from = null, to = null } = {}) {
  const inRange = (at) => {
    const t = at ? new Date(at).getTime() : NaN;
    return !Number.isNaN(t) && (!from || t >= from.getTime()) && (!to || t < to.getTime());
  };
  const range = { ...(from && { $gte: from }), ...(to && { $lt: to }) };
  const hasRange = Object.keys(range).length > 0;

  // Throws if OrnaVerse is down: without the LIVE check UAT test data would leak in.
  const live = await getLiveCustomers();
  const [names, viewed, wishlists, changes, purchases, visits] = await Promise.all([
    getStoreNames(db),
    db.collection(COLLECTIONS.RECENTLY_VIEWED).find(from ? { updatedAt: { $gte: from } } : {}).toArray(),
    db.collection(COLLECTIONS.WISHLIST).find(from ? { updatedAt: { $gte: from } } : {}).toArray(),
    db.collection(COLLECTIONS.CHANGE_LOG)
      .find({ kind: { $in: ['view', 'wishlist_removed', 'cart_started', 'cart_item_added', 'cart_item_removed'] }, ...(hasRange && { at: range }) })
      .toArray(),
    db.collection(COLLECTIONS.BUYER_PURCHASES)
      .find({ ...LIVE_PURCHASES, documentType: { $in: ['invoice', 'order'] }, ...(hasRange && { documentDate: billDateRange(from, to) }) })
      .toArray(),
    walkInVisits(from).catch((err) => {
      console.error('[webengage-export] OrnaVerse walk-ins skipped:', err?.message ?? err);
      return null;
    }),
  ]);

  const events = [];
  let skipped = 0;
  const keyFor = (mobile, partyId) => {
    const own = mobileKey(mobile);
    if (own) return own;
    const liveMobile = partyId != null ? live.get(partyId) : null;
    return liveMobile && liveMobile.length >= 10 ? liveMobile.slice(-10) : null;
  };
  const add = ({ key, eventName, at, eventData, customerName, store }) => {
    if (!inRange(at)) return;
    const userId = toUserId(key);
    if (!userId) { skipped += 1; return; }
    events.push({
      userId,
      eventName,
      eventTime: webEngageTime(at),
      eventData: stripEmpty({ ...eventData, ...(eventName !== 'POS_Event' && { source: SOURCE }) }),
      customerName: customerName ?? null,
      store: store ?? null,
      _at: new Date(at).getTime(),
    });
  };

  for (const doc of viewed) {
    if (!isLiveRecord(live, doc.party_id, doc.customerMobile)) continue;
    const key = doc.mobileKey ?? keyFor(doc.customerMobile, doc.party_id);
    for (const item of doc.items ?? []) {
      add({ key, eventName: 'productView', at: item.viewedAt, eventData: productViewData(item), customerName: doc.customerName });
    }
  }

  for (const doc of wishlists) {
    if (!isLiveRecord(live, doc.party_id, doc.customerMobile)) continue;
    const key = doc.mobileKey ?? keyFor(doc.customerMobile, doc.party_id);
    for (const item of doc.items ?? []) {
      add({
        key, eventName: 'addToWishlist', at: item.addedAt, customerName: doc.customerName,
        eventData: wishlistData({ name: item.item_name, sku: item.item_code, image: item.image ?? item.image_url ?? item.image_1 }),
      });
    }
  }

  for (const c of changes) {
    if (!isLiveRecord(live, c.partyId, c.customerMobile)) continue;
    const key = c.mobile ?? keyFor(c.customerMobile, c.partyId);
    const store = (c.companyIds ?? []).map((id) => storeName(names, id)).join(' + ') || null;
    const base = { key, at: c.at, customerName: c.customer, store };
    if (c.kind === 'view') {
      // Archived view: only name and code survive.
      const [name, code] = String(c.detail ?? '').split(' · ');
      add({ ...base, eventName: 'productView', eventData: productViewData({ item_name: name, item_code: code }) });
    } else if (c.kind === 'wishlist_removed') {
      for (const i of itemsFromDetail(c)) add({ ...base, eventName: 'removeFromWishlist', eventData: wishlistData(i) });
    } else if (c.kind === 'cart_item_removed') {
      for (const i of itemsFromDetail(c)) add({ ...base, eventName: 'removeFromCart', eventData: removeFromCartData(i) });
    } else {
      for (const i of itemsFromDetail(c)) add({ ...base, eventName: 'addToCart', eventData: addToCartData(i) });
    }
  }

  for (const p of purchases) {
    add({
      key: keyFor(p.customerMobile, p.customerId), eventName: 'purchase', at: billTime(p), eventData: purchaseData(p),
      customerName: p.customerName, store: names.get(p.companyId) ?? p.storeName ?? storeName(names, p.companyId),
    });
  }

  for (const v of visits ?? []) {
    const key = mobileKey(v.mobile);
    add({
      key, eventName: 'POS_Event', at: v.date, eventData: walkInData(v, v.date, toUserId(key), names),
      customerName: v.customer_name?.trim() || null, store: names.get(v.company_id) ?? v.mailing_name ?? null,
    });
  }

  events.sort((a, b) => b._at - a._at);
  for (const e of events) delete e._at;
  return { events, skipped, walkInsLoaded: visits !== null };
}

// ── file formats ──

/** The exact body WebEngage's POST /events takes, one per event. */
export const toApiJson = (events) => JSON.stringify(
  events.map(({ userId, eventName, eventTime, eventData }) => ({ userId, eventName, eventTime, eventData })),
  null, 2,
);

const CSV_COLUMNS = [
  ['userId', (e) => e.userId],
  ['eventName', (e) => e.eventName],
  ['eventTime', (e) => e.eventTime],
  ['customerName', (e) => e.customerName],
  ['store', (e) => e.store],
  ['productName', (e) => e.eventData.productName ?? e.eventData.items?.map((i) => i.item_name).join(' | ')],
  ['sku', (e) => e.eventData.sku],
  ['quantity', (e) => e.eventData.quantity],
  ['price', (e) => e.eventData.offerPrice ?? e.eventData.price],
  ['transactionId', (e) => e.eventData.transaction_id],
  ['value', (e) => e.eventData.value],
  ['eventData', (e) => JSON.stringify(e.eventData)],
];

const csvCell = (v) => {
  if (v == null) return '';
  const s = String(v);
  // Leading = + - @ would run as a formula in Excel.
  const safe = /^[=+\-@]/.test(s) && !/^[+-]?\d/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** One row per event; BOM so Excel opens it as UTF-8. */
export const toCsv = (events) => `﻿${[
  CSV_COLUMNS.map(([h]) => h).join(','),
  ...events.map((e) => CSV_COLUMNS.map(([, get]) => csvCell(get(e))).join(',')),
].join('\r\n')}\r\n`;
