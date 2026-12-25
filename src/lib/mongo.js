// src/lib/mongo.js
//
// This app's OWN MongoDB connection — deliberately not imported from
// lucira-pos, even though it points at the exact same Atlas
// cluster/database. Sharing the connection STRING (same data) is fine and
// expected for an admin viewer; sharing the connection CODE would create a
// dependency between the two repos, which is exactly what this project is
// supposed to avoid (see README.md).
//
// Caches the connection on `globalThis` across Next.js dev-mode hot-reloads
// and repeated route-handler invocations — same reasoning as lucira-pos's
// own src/lib/mongo/client.js.
//
// DB NAME: not a separate env var. MONGODB_URI's own path names the
// database (".../lucira_pos?..."), and MongoClient.db() with no argument
// uses exactly that.

import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error('[lucira-pos-admin] MONGODB_URI is not set. Add it to .env.local.');
}

let cachedClientPromise = globalThis._posAdminMongoClientPromise;

if (!cachedClientPromise) {
  const client = new MongoClient(uri);
  cachedClientPromise = client.connect();
  globalThis._posAdminMongoClientPromise = cachedClientPromise;
}

export async function getDb() {
  const client = await cachedClientPromise;
  return client.db();
}

// Collection names as lucira-pos itself defines them (see that repo's
// src/lib/mongo/*.js — each file's own `COLLECTION` constant). Named here,
// not imported, for the same "no cross-repo code dependency" reason above;
// if lucira-pos ever renames one of these, this file needs updating by
// hand to match — that's the accepted cost of staying decoupled.
export const COLLECTIONS = {
  ABANDONED_CARTS: 'abandonedCarts_POS',
  BUYER_PURCHASES: 'buyerPurchases_POS',
  POS_SESSIONS:    'posSessions_POS',
  WALKINS:         'walkins_POS',
  CUSTOMERS:       'customers_POS',
  RECENTLY_VIEWED: 'recentlyViewed_POS',
  WISHLIST:        'wishlist_POS',

  // Admin-OWNED collections (written by lib/collector.js; lucira-pos never
  // touches them, and the admin never writes to the POS's own ones above).
  CHANGE_LOG:      'adminChangeLog',
  SNAPSHOTS:       'adminSnapshots',
  ADMIN_META:      'adminMeta',

  // Store announcements: written here (lib/announcements.js), READ by
  // lucira-pos (its lib/mongo/announcements.js) — keep both names in step.
  ANNOUNCEMENTS:   'adminAnnouncements',
  // Written by lucira-pos when an operator closes a "show once" announcement; read-only here.
  ANNOUNCEMENT_READS: 'announcementReads_POS',

  // Store targets: written here (lib/targets.js), READ by lucira-pos (its lib/mongo/storeTargets.js).
  STORE_TARGETS:   'storeTargets',
  STORE_TARGET_LOG: 'storeTargetLog',
  // Written by lucira-pos each time a store's dashboard works out its progress; read-only here.
  STORE_TARGET_PROGRESS: 'storeTargetProgress_POS',

  // Head-office follow-up lists: written here (lib/followUps), READ by lucira-pos (its lib/mongo/hqFollowUps.js).
  HQ_LISTS:        'hqFollowUpLists',
  HQ_ITEMS:        'hqFollowUpItems',
  // lucira-pos's own collections, read-only here: call logs and its copy of OrnaVerse walk-ins.
  BUYER_CALLS:     'buyerCalls_POS',
  CRM_VISITS:      'crmVisits_POS',

  // Loss of sale (lib/lossOfSale.js). Settings and questions: written here, READ by lucira-pos (its
  // lib/mongo/lossOfSale.js).
  LOSS_OF_SALE_SETTINGS:  'lossOfSaleSettings',
  // Written by lucira-pos: "Did the sale happen?" answered at each customer logout; read-only here.
  LOSS_OF_SALE_EVENTS:    'lossOfSaleEvents_POS',
  // Written by lucira-pos: each loss of sale form filled in on the POS; read-only here.
  LOSS_OF_SALE_RECORDS:   'lossOfSaleRecords_POS',

  // Catalogue stock (lib/catalogStock.js). Settings: written here, READ by lucira-pos (its
  // lib/catalog/stockLocationRules.js). Location names: written by lucira-pos as OrnaVerse sends them; read here.
  CATALOG_STOCK_SETTINGS:  'catalogStockSettings',
  CATALOG_STOCK_LOCATIONS: 'catalogStockLocations_POS',

  // System health (lib/systemHealth.js). Settings: written here, READ by lucira-pos (its lib/health/posHealth.js:
  // the on/off switch and the secret that signs the admin's request for the full report). Checks: admin-owned.
  SYSTEM_HEALTH_SETTINGS: 'systemHealthSettings',
  SYSTEM_HEALTH_CHECKS:   'systemHealthChecks',
};
