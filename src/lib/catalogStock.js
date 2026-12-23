// src/lib/catalogStock.js
//
// Catalogue stock. OrnaVerse counts a piece as in stock wherever it sits — Finish Goods, but also Raw Material,
// Repair, QC, Production and so on. With the switch on, the POS catalogue (badge, store counts, search, product
// page) counts only the locations ticked here. Display only: billing, transfers and repairs are never changed.
// Off, or no location ticked, the POS catalogue shows stock exactly as OrnaVerse sends it.
//
// catalogStockSettings        written here, READ by lucira-pos (its lib/catalog/stockLocationRules.js) — keep both
//                             in step. The POS picks a change up within about a minute.
//   { _id: 'master', enabled, locations: string[], exemptCompanyIds: number[], customLocations: string[], updatedAt, updatedBy }
//   customLocations: names typed in on the page (kept until removed there), besides the ones OrnaVerse sends.
//   hiddenLocations: OrnaVerse names removed from the page's list (shown again with "Show hidden names").
//   exemptCompanyIds: stores whose stock is shown from every location, whatever is ticked.
//
// catalogStockLocations_POS   written by lucira-pos, read here: every location name OrnaVerse has sent it.
//   { _id: <name>, name, lastSeenAt }

import { COLLECTIONS } from './mongo';
import { getStores } from './stores';

export class CatalogStockInputError extends Error {}

const MASTER_ID = 'master';
export const DEFAULT_LOCATIONS = ['Finish Goods'];
// Every location name LIVE OrnaVerse reported across all stores' stock on 2026-12-23, offered up front. Names the
// POS sees later are added from catalogStockLocations_POS, and any other name can be typed in on the page.
const KNOWN_LOCATIONS = [
  'Finish Goods', 'Raw Material', 'Production', 'Repair', 'QC', 'Vendor Return', 'Melting Stock', 'Market Place',
  'Certificate Pending', 'Reserved Against Order', 'Lost InTransit', 'Pune JM Road', 'Paschim Vihar', 'Hyderabad Kondapur',
];
const MAX_LOCATIONS = 50;
const MAX_NAME = 80;

/** The switch, the ticked locations, the stores left out, every location name seen, and every store. */
export async function getSettings(db) {
  const [doc, seen, stores] = await Promise.all([
    db.collection(COLLECTIONS.CATALOG_STOCK_SETTINGS).findOne({ _id: MASTER_ID }),
    db.collection(COLLECTIONS.CATALOG_STOCK_LOCATIONS).find({}, { projection: { name: 1, lastSeenAt: 1 } }).toArray(),
    getStores(db),
  ]);
  const locations = doc ? (doc.locations ?? []) : DEFAULT_LOCATIONS;
  const customLocations = doc?.customLocations ?? [];
  const known = new Map(seen.map((s) => [s.name.toLowerCase(), { name: s.name, lastSeenAt: s.lastSeenAt ?? null, custom: false }]));
  for (const name of KNOWN_LOCATIONS) {
    if (!known.has(name.toLowerCase())) known.set(name.toLowerCase(), { name, lastSeenAt: null, custom: false });
  }
  // Typed-in names (and any ticked name OrnaVerse hasn't sent) can be removed on the page.
  for (const name of [...customLocations, ...locations]) {
    if (!known.has(name.toLowerCase())) known.set(name.toLowerCase(), { name, lastSeenAt: null, custom: true });
  }
  return {
    enabled: !!doc?.enabled,
    locations,
    exemptCompanyIds: doc?.exemptCompanyIds ?? [],
    customLocations: [...known.values()].filter((l) => l.custom).map((l) => l.name),
    hiddenLocations: doc?.hiddenLocations ?? [],
    updatedAt: doc?.updatedAt ?? null,
    updatedBy: doc?.updatedBy ?? null,
    knownLocations: [...known.values()].sort((a, b) => a.name.localeCompare(b.name)),
    stores: stores.map((s) => ({ companyId: s.companyId, name: s.name, code: s.code })),
  };
}

function cleanLocations(value) {
  if (!Array.isArray(value)) throw new CatalogStockInputError('Invalid list of locations.');
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!name) continue;
    if (name.length > MAX_NAME) throw new CatalogStockInputError(`"${name.slice(0, 20)}…" is too long for a location name.`);
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  if (out.length > MAX_LOCATIONS) throw new CatalogStockInputError('Too many locations.');
  return out;
}

async function cleanStores(db, value) {
  if (!Array.isArray(value)) throw new CatalogStockInputError('Invalid list of stores.');
  const ids = [...new Set(value.map(Number))];
  const known = new Set((await getStores(db)).map((s) => s.companyId));
  const unknown = ids.filter((id) => !Number.isInteger(id) || !known.has(id));
  if (unknown.length) throw new CatalogStockInputError('A store in the list no longer exists — reload and try again.');
  return ids;
}

/** { enabled?, locations?, exemptCompanyIds?, customLocations?, hiddenLocations? } — only what is sent changes. On needs at least one location. */
export async function updateSettings(db, input, username) {
  const col = db.collection(COLLECTIONS.CATALOG_STOCK_SETTINGS);
  const current = await col.findOne({ _id: MASTER_ID });
  const fields = {};
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') throw new CatalogStockInputError('Invalid on/off value.');
    fields.enabled = input.enabled;
  }
  if (input.locations !== undefined) fields.locations = cleanLocations(input.locations);
  if (input.customLocations !== undefined) fields.customLocations = cleanLocations(input.customLocations);
  if (input.hiddenLocations !== undefined) fields.hiddenLocations = cleanLocations(input.hiddenLocations);
  if (input.exemptCompanyIds !== undefined) fields.exemptCompanyIds = await cleanStores(db, input.exemptCompanyIds);

  const enabled = fields.enabled ?? !!current?.enabled;
  const locations = fields.locations ?? current?.locations ?? DEFAULT_LOCATIONS;
  if (enabled && !locations.length) {
    throw new CatalogStockInputError('Tick at least one location before turning this on — otherwise nothing would show as in stock.');
  }
  await col.updateOne(
    { _id: MASTER_ID },
    {
      $set: { ...fields, updatedAt: new Date(), updatedBy: username },
      $setOnInsert: {
        ...(fields.locations === undefined && { locations: DEFAULT_LOCATIONS }),
        ...(fields.exemptCompanyIds === undefined && { exemptCompanyIds: [] }),
      },
    },
    { upsert: true },
  );
}
