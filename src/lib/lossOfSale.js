// src/lib/lossOfSale.js
//
// Loss of sale, recorded entirely in the POS (no Google Forms). When staff end a customer's visit on the POS
// (header ×, or switching customer), a store that has it turned on asks "Did the sale happen?":
//   Yes → the usual Voice of Lucira feedback.
//   No  → the visit ends and the POS's own loss of sale form opens (lucira-pos /loss-of-sale/new). Staff cannot
//         leave it until it is saved. The questions are one common set for every store, kept in the POS
//         (lucira-pos lib/lossOfSale/questions.js); store, date, customer and Jewelry Consultant are filled in there.
// Turned off (master or store) → the POS shows the usual feedback prompt, exactly as before.
// Stores see their own records on the POS's Loss of Sale page; super admins (HO) see every store there.
// This admin only switches it on and off (master + each store); questions and records live in the POS.
//
// lossOfSaleSettings   written here, READ by lucira-pos (its lib/mongo/lossOfSale.js) — keep both in step.
//   { _id: 'master', enabled, updatedAt, updatedBy }
//   { _id: 'store:<company_id>', companyId, enabled, updatedAt, updatedBy }   (older docs may still carry the
//                                                                               Google formUrl/webhookKey; unused)
//   { _id: 'questions', … }   an older admin-edited question set; no longer written here (the POS's defaults apply)
//   The POS asks only when master.enabled && store.enabled.
//
// lossOfSaleEvents_POS  written by lucira-pos, read-only here: one per "Did the sale happen?" answer.
//   { env, store: { id, name, code }, customer: { party_id, name, mobile }, jc: { id, name }, saleHappened,
//     posCheck: 'yes'|'no'|null (OrnaVerse: a posted bill or order for this customer here today),
//     mismatch, warned, user, at, day, recordId? (the form filled in for a "No") }
//
// lossOfSaleRecords_POS written by lucira-pos, read-only here: one per loss of sale form.
//   { env, store, customer: { party_id, name, mobile, mobileMasked }, jc, answers: [{ id, question, type, value,
//     otherText }], questionsVersion, source: 'end_visit'|'manual', eventId, day, submitted_at, submitted_by }
//
// The admin is LIVE-only, so only LIVE POS data is listed.

import { COLLECTIONS } from './mongo';
import { getStores } from './stores';

export class LossOfSaleInputError extends Error {}

const MASTER_ID = 'master';
const QUESTIONS_ID = 'questions';
const storeDocId = (companyId) => `store:${companyId}`;

/** The master switch, and every store with its own switch and how many forms it has recorded. */
export async function getSettings(db) {
  const [docs, stores, recordStats] = await Promise.all([
    db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).find({ _id: { $ne: QUESTIONS_ID } }).toArray(),
    getStores(db),
    db.collection(COLLECTIONS.LOSS_OF_SALE_RECORDS).aggregate([
      { $match: { env: 'LIVE' } },
      { $group: { _id: '$store.id', count: { $sum: 1 }, last: { $max: '$submitted_at' } } },
    ]).toArray(),
  ]);
  const master = docs.find((d) => d._id === MASTER_ID);
  const byStore = new Map(docs.filter((d) => d._id !== MASTER_ID).map((d) => [d.companyId, d]));
  const stats = new Map(recordStats.map((r) => [r._id, r]));

  return {
    master: { enabled: !!master?.enabled, updatedAt: master?.updatedAt ?? null, updatedBy: master?.updatedBy ?? null },
    stores: stores.map((s) => {
      const d = byStore.get(s.companyId);
      const st = stats.get(s.companyId);
      return {
        companyId: s.companyId,
        name: s.name,
        code: s.code,
        isHeadOffice: s.isHeadOffice,
        enabled: !!d?.enabled,
        records: st?.count ?? 0,
        lastRecordAt: st?.last ?? null,
        updatedAt: d?.updatedAt ?? null,
        updatedBy: d?.updatedBy ?? null,
      };
    }),
  };
}

export async function setMaster(db, enabled, username) {
  if (typeof enabled !== 'boolean') throw new LossOfSaleInputError('Invalid on/off value.');
  await db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).updateOne(
    { _id: MASTER_ID },
    { $set: { enabled, updatedAt: new Date(), updatedBy: username } },
    { upsert: true },
  );
}

async function knownStore(db, companyId) {
  const id = Number(companyId);
  const store = Number.isInteger(id) ? (await getStores(db)).find((s) => s.companyId === id) : null;
  if (!store) throw new LossOfSaleInputError('That store no longer exists — reload and try again.');
  return store;
}

/** Turns one store on or off. */
export async function updateStore(db, companyId, input, username) {
  const store = await knownStore(db, companyId);
  if (typeof input.enabled !== 'boolean') throw new LossOfSaleInputError('Invalid on/off value.');
  await db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).updateOne(
    { _id: storeDocId(store.companyId) },
    { $set: { companyId: store.companyId, enabled: input.enabled, updatedAt: new Date(), updatedBy: username } },
    { upsert: true },
  );
}
