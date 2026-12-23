// src/lib/lossOfSale.js
//
// Loss of sale. When staff end a customer's visit on the POS (header ×, or switching customer), a store that has
// it turned on asks "Did the sale happen?":
//   Yes → the usual Voice of Lucira feedback.
//   No  → that store's own Google Form opens in a new tab, for staff to fill in the loss of sale.
// Turned off (master or store), or no form link → the POS shows the usual feedback prompt, exactly as before.
//
// lossOfSaleSettings   written here, READ by lucira-pos (its lib/mongo/lossOfSale.js) — keep both in step.
//   { _id: 'master', enabled, updatedAt, updatedBy }
//   { _id: 'store:<company_id>', companyId, enabled, formUrl, webhookKey, keyCreatedAt, updatedAt, updatedBy }
//   The POS asks only when master.enabled && store.enabled && formUrl.
//
// lossOfSaleResponses  every answer to a store's Google Form, posted by the small Apps Script on that form
//   (scriptFor below) to /api/loss-of-sale/webhook. The store's own webhookKey identifies the store, so a key
//   only ever writes to its own store. Unique on (companyId, responseId): a re-send never doubles a response.
//   { companyId, store: { id, name, code }, responseId, formId, formTitle, respondentEmail,
//     submittedAt, receivedAt, lastReceivedAt, answers: [{ question, answer }] }
//
// lossOfSaleEvents_POS written by lucira-pos, read-only here: one per "Did the sale happen?" answer.
//   { env, store: { id, name, code }, customer: { party_id, name, mobile }, jc: { id, name }, saleHappened,
//     posCheck: 'yes'|'no'|null (OrnaVerse: a posted bill or order for this customer here today),
//     mismatch, warned, formOpened, user, at, day }
//
// The admin is LIVE-only, so only LIVE POS answers are listed.

import { randomBytes } from 'crypto';
import { COLLECTIONS } from './mongo';
import { getStores } from './stores';

export class LossOfSaleInputError extends Error {}

const MASTER_ID = 'master';
const storeDocId = (companyId) => `store:${companyId}`;
const MAX_URL = 500;

/** A Google Forms link: docs.google.com/forms/… or forms.gle/…, https only. Returns the cleaned link. */
export function checkFormUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (raw.length > MAX_URL) throw new LossOfSaleInputError('That link is too long.');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new LossOfSaleInputError('That is not a valid link. Paste the form\'s link from Google Forms ("Send" → link).');
  }
  const host = url.hostname.toLowerCase();
  const isGoogleForm = (host === 'docs.google.com' && url.pathname.startsWith('/forms/')) || host === 'forms.gle';
  if (url.protocol !== 'https:' || !isGoogleForm) {
    throw new LossOfSaleInputError('Only Google Forms links are allowed (docs.google.com/forms/… or forms.gle/…).');
  }
  return url.toString();
}

const newKey = () => `los_${randomBytes(24).toString('base64url')}`;
const keyHint = (key) => (key ? `${key.slice(0, 6)}…${key.slice(-4)}` : null);

let indexesReady = null;
function ensureIndexes(db) {
  indexesReady ??= Promise.all([
    db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).createIndex({ webhookKey: 1 }, { unique: true, sparse: true }),
    db.collection(COLLECTIONS.LOSS_OF_SALE_RESPONSES).createIndex({ companyId: 1, responseId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.LOSS_OF_SALE_RESPONSES).createIndex({ submittedAt: -1 }),
  ]).catch((err) => {
    indexesReady = null;
    throw err;
  });
  return indexesReady;
}

/** The master switch, and every store with its own switch, form link and when its form last sent a response. */
export async function getSettings(db) {
  const settings = db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS);
  const [docs, stores, responseStats] = await Promise.all([
    settings.find({}).toArray(),
    getStores(db),
    db.collection(COLLECTIONS.LOSS_OF_SALE_RESPONSES).aggregate([
      { $group: { _id: '$companyId', count: { $sum: 1 }, last: { $max: '$receivedAt' } } },
    ]).toArray(),
  ]);
  const master = docs.find((d) => d._id === MASTER_ID);
  const byStore = new Map(docs.filter((d) => d._id !== MASTER_ID).map((d) => [d.companyId, d]));
  const stats = new Map(responseStats.map((r) => [r._id, r]));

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
        formUrl: d?.formUrl ?? null,
        keyHint: keyHint(d?.webhookKey),
        responses: st?.count ?? 0,
        lastResponseAt: st?.last ?? null,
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

/**
 * Turns a store on/off and/or sets its form link. A store can only be on with a form link. Its webhook key is
 * made the first time it is saved, and kept after (regenerateKey replaces it).
 */
export async function updateStore(db, companyId, input, username) {
  await ensureIndexes(db);
  const store = await knownStore(db, companyId);
  const col = db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS);
  const current = await col.findOne({ _id: storeDocId(store.companyId) });

  const fields = {};
  if (input.formUrl !== undefined) fields.formUrl = checkFormUrl(input.formUrl);
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') throw new LossOfSaleInputError('Invalid on/off value.');
    fields.enabled = input.enabled;
  }
  const formUrl = fields.formUrl !== undefined ? fields.formUrl : current?.formUrl ?? null;
  const enabled = fields.enabled !== undefined ? fields.enabled : !!current?.enabled;
  if (enabled && !formUrl) {
    throw new LossOfSaleInputError('Add the store\'s Google Form link before turning loss of sale on.');
  }

  const now = new Date();
  await col.updateOne(
    { _id: storeDocId(store.companyId) },
    { $set: { ...fields, companyId: store.companyId, updatedAt: now, updatedBy: username } },
    { upsert: true },
  );
  if (!current?.webhookKey) {
    await col.updateOne({ _id: storeDocId(store.companyId), webhookKey: { $exists: false } }, { $set: { webhookKey: newKey(), keyCreatedAt: now } });
  }
}

/** The store's webhook key and the Apps Script to paste into its form. */
export async function getStoreScript(db, companyId, origin) {
  await ensureIndexes(db);
  const store = await knownStore(db, companyId);
  const col = db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS);
  const now = new Date();
  // A store gets a key as soon as someone opens its setup, even before a link is saved.
  await col.updateOne(
    { _id: storeDocId(store.companyId), webhookKey: { $exists: false } },
    { $set: { companyId: store.companyId, webhookKey: newKey(), keyCreatedAt: now }, $setOnInsert: { enabled: false, formUrl: null } },
    { upsert: true },
  ).catch((err) => {
    if (err?.code !== 11000) throw err; // a key already exists (race with another tab) — fine
  });
  const doc = await col.findOne({ _id: storeDocId(store.companyId) });
  return {
    store: { id: store.companyId, name: store.name, code: store.code },
    keyCreatedAt: doc.keyCreatedAt ?? null,
    script: scriptFor({ endpoint: `${origin}/api/loss-of-sale/webhook`, key: doc.webhookKey, store }),
  };
}

/** A new key for the store; the old one stops working at once (the form's script then needs the new one). */
export async function regenerateKey(db, companyId, username) {
  await ensureIndexes(db);
  const store = await knownStore(db, companyId);
  await db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).updateOne(
    { _id: storeDocId(store.companyId) },
    { $set: { companyId: store.companyId, webhookKey: newKey(), keyCreatedAt: new Date(), updatedAt: new Date(), updatedBy: username } },
    { upsert: true },
  );
}

/** Google Apps Script for one store's form — the same for every form except the key and store name. */
export function scriptFor({ endpoint, key, store }) {
  return `// Lucira POS — Loss of Sale
// Sends every response of this Google Form to Lucira POS Admin, for ${store.name}${store.code ? ` (${store.code})` : ''}.
// Set up once: Extensions → Apps Script, paste this, Save, then choose "install" and press Run (allow access).
// Responses already in the form: choose "sendAllExisting" and press Run (safe to repeat — duplicates are ignored).

const LUCIRA_ENDPOINT = '${endpoint}';
const LUCIRA_KEY = '${key}';

function install() {
  const form = FormApp.getActiveForm();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sendToLucira')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendToLucira').forForm(form).onFormSubmit().create();
}

function sendToLucira(e) {
  send_(e.response);
}

function sendAllExisting() {
  FormApp.getActiveForm().getResponses().forEach(send_);
}

function send_(response) {
  const form = FormApp.getActiveForm();
  const answers = response.getItemResponses().map((r) => {
    const value = r.getResponse();
    const text = Array.isArray(value)
      ? value.map((v) => (Array.isArray(v) ? v.join(', ') : v)).join(' | ')
      : String(value == null ? '' : value);
    return { question: r.getItem().getTitle(), answer: text };
  });
  const res = UrlFetchApp.fetch(LUCIRA_ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + LUCIRA_KEY },
    payload: JSON.stringify({
      responseId: response.getId(),
      submittedAt: response.getTimestamp().toISOString(),
      respondentEmail: response.getRespondentEmail() || null,
      formId: form.getId(),
      formTitle: form.getTitle(),
      answers: answers,
    }),
  });
  if (res.getResponseCode() >= 300) {
    throw new Error('Lucira POS did not save the response (' + res.getResponseCode() + '): ' + res.getContentText());
  }
}
`;
}

// ── Webhook ──────────────────────────────────────────────────────────────────────────────────────────────────────

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
const MAX_ANSWERS = 200;

/** The store a webhook key belongs to, or null. */
export async function storeForKey(db, key) {
  if (typeof key !== 'string' || !key.startsWith('los_') || key.length > 100) return null;
  return db.collection(COLLECTIONS.LOSS_OF_SALE_SETTINGS).findOne({ webhookKey: key }, { projection: { companyId: 1 } });
}

/** Saves one form response for the key's store. Returns { created } (false = already had it). */
export async function ingestResponse(db, companyId, body) {
  await ensureIndexes(db);
  const responseId = str(body?.responseId, 200);
  if (!responseId) throw new LossOfSaleInputError('responseId is required.');
  const submittedAt = new Date(body?.submittedAt);
  const now = new Date();
  if (Number.isNaN(submittedAt.getTime()) || submittedAt > new Date(now.getTime() + 24 * 3600 * 1000)) {
    throw new LossOfSaleInputError('submittedAt must be a valid time.');
  }
  if (!Array.isArray(body?.answers) || body.answers.length > MAX_ANSWERS) {
    throw new LossOfSaleInputError(`answers must be a list of at most ${MAX_ANSWERS}.`);
  }
  const answers = body.answers.map((a) => ({
    question: str(a?.question, 1000) ?? '',
    answer: typeof a?.answer === 'string' ? a.answer.slice(0, 10000) : String(a?.answer ?? '').slice(0, 10000),
  }));

  const store = (await getStores(db)).find((s) => s.companyId === companyId);
  const result = await db.collection(COLLECTIONS.LOSS_OF_SALE_RESPONSES).updateOne(
    { companyId, responseId },
    {
      $setOnInsert: {
        companyId,
        store: { id: companyId, name: store?.name ?? null, code: store?.code ?? null },
        responseId,
        formId: str(body?.formId, 200),
        formTitle: str(body?.formTitle, 300),
        respondentEmail: str(body?.respondentEmail, 200),
        submittedAt,
        receivedAt: now,
        answers,
      },
      $set: { lastReceivedAt: now },
    },
    { upsert: true },
  );
  return { created: result.upsertedCount === 1 };
}

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Form responses in [from, to), newest first. */
export async function listResponses(db, { from, to, store }) {
  const docs = await db.collection(COLLECTIONS.LOSS_OF_SALE_RESPONSES)
    .find({ submittedAt: { $gte: from, $lt: to }, ...(store != null && { companyId: store }) })
    .sort({ submittedAt: -1 })
    .limit(2000)
    .toArray();
  return docs.map((d) => ({
    id: String(d._id),
    storeId: d.companyId,
    storeName: d.store?.name ?? null,
    storeCode: d.store?.code ?? null,
    submittedAt: d.submittedAt,
    receivedAt: d.receivedAt,
    respondentEmail: d.respondentEmail ?? null,
    formTitle: d.formTitle ?? null,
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
    formOpened: !!d.formOpened,
    user: d.user ?? null,
  }));
}
