// src/lib/lossOfSale.js
//
// Loss of sale, recorded entirely in the POS (no Google Forms). When staff end a customer's visit on the POS
// (header ×, or switching customer), a store that has it turned on asks "Did the sale happen?":
//   Yes → the usual Voice of Lucira feedback.
//   No  → the visit ends and the POS's own loss of sale form opens (lucira-pos /loss-of-sale/new). Staff cannot
//         leave it until it is saved. The form asks the questions set here (lib/lossOfSaleQuestions.js); store,
//         date, customer name and mobile and the Jewelry Consultant are filled in by the POS.
// Turned off (master or store) → the POS shows the usual feedback prompt, exactly as before.
// Stores see their own records on the POS's Loss of Sale page; super admins see every store there.
//
// lossOfSaleSettings   written here, READ by lucira-pos (its lib/mongo/lossOfSale.js) — keep both in step.
//   { _id: 'master', enabled, updatedAt, updatedBy }
//   { _id: 'store:<company_id>', companyId, enabled, updatedAt, updatedBy }   (older docs may still carry the
//                                                                               Google formUrl/webhookKey; unused)
//   { _id: 'questions', questions, version, updatedAt, updatedBy }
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
import { DEFAULT_QUESTIONS, validateQuestions } from './lossOfSaleQuestions';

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

// ── Questions ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The question set the POS asks now (the defaults until one is saved here). */
export async function getQuestions(db) {
  const doc = await db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).findOne({ _id: QUESTIONS_ID });
  if (!Array.isArray(doc?.questions) || !doc.questions.length) {
    return { questions: DEFAULT_QUESTIONS, version: 0, isDefault: true, updatedAt: null, updatedBy: null };
  }
  return {
    questions: doc.questions,
    version: doc.version ?? 1,
    isDefault: false,
    updatedAt: doc.updatedAt ?? null,
    updatedBy: doc.updatedBy ?? null,
  };
}

/**
 * Saves a new question set. `version` is the one the editor loaded: if someone saved in between, nothing is
 * overwritten and the editor is asked to reload.
 */
export async function saveQuestions(db, { questions, version }, username) {
  const clean = validateQuestions(questions);
  const col = db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS);
  const current = await col.findOne({ _id: QUESTIONS_ID }, { projection: { version: 1 } });
  const currentVersion = current?.version ?? 0;
  if (Number(version) !== currentVersion) {
    throw new LossOfSaleInputError('Someone else changed the questions while you were editing. Reload to see their version.');
  }
  const next = currentVersion + 1;
  const result = await col.updateOne(
    { _id: QUESTIONS_ID, ...(current ? { version: currentVersion } : {}) },
    { $set: { questions: clean, version: next, updatedAt: new Date(), updatedBy: username } },
    { upsert: !current },
  ).catch((err) => {
    if (err?.code === 11000) return { matchedCount: 0, upsertedCount: 0 };
    throw err;
  });
  if (!result.matchedCount && !result.upsertedCount) {
    throw new LossOfSaleInputError('Someone else changed the questions while you were editing. Reload to see their version.');
  }
  return { questions: clean, version: next };
}

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Loss of sale forms (LIVE) in [from, to), newest first. */
export async function listRecords(db, { from, to, store }) {
  const docs = await db.collection(COLLECTIONS.LOSS_OF_SALE_RECORDS)
    .find(
      { env: 'LIVE', submitted_at: { $gte: from, $lt: to }, ...(store != null && { 'store.id': store }) },
      { projection: { clientId: 0 } },
    )
    .sort({ submitted_at: -1 })
    .limit(5000)
    .toArray();
  return docs.map((d) => ({
    id: String(d._id),
    submittedAt: d.submitted_at,
    storeId: d.store?.id ?? null,
    storeName: d.store?.name ?? null,
    storeCode: d.store?.code ?? null,
    customerName: d.customer?.name ?? null,
    customerMobile: d.customer?.mobile ?? null,
    mobileMasked: !!d.customer?.mobileMasked,
    jcId: d.jc?.id ?? null,
    jcName: d.jc?.name ?? null,
    source: d.source ?? 'manual',
    eventId: d.eventId ? String(d.eventId) : null,
    user: d.submitted_by ?? null,
    answers: d.answers ?? [],
  }));
}

/** POS "Did the sale happen?" answers (LIVE) in [from, to), newest first. */
export async function listEvents(db, { from, to, store }) {
  const docs = await db.collection(COLLECTIONS.LOSS_OF_SALE_EVENTS)
    .find({ env: 'LIVE', at: { $gte: from, $lt: to }, ...(store != null && { 'store.id': store }) })
    .sort({ at: -1 })
    .limit(5000)
    .toArray();
  return docs.map((d) => ({
    id: String(d._id),
    at: d.at,
    storeId: d.store?.id ?? null,
    storeName: d.store?.name ?? null,
    storeCode: d.store?.code ?? null,
    jcId: d.jc?.id ?? null,
    jcName: d.jc?.name ?? null,
    customerName: d.customer?.name ?? null,
    customerMobile: d.customer?.mobile ?? null,
    saleHappened: !!d.saleHappened,
    posCheck: d.posCheck ?? null,
    mismatch: !!d.mismatch,
    warned: !!d.warned,
    // Before the form moved into the POS (25 Dec 2026), a "No" opened a Google Form instead.
    googleForm: d.formOpened !== undefined,
    formFilled: !!d.recordId,
    user: d.user ?? null,
  }));
}
