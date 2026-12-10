// src/lib/announcements.js
//
// Store announcements: typed here, shown on the POS dashboard of the stores
// they target (lucira-pos reads adminAnnouncements — see its
// lib/mongo/announcements.js for the display side).
//
//   mode 'pinned'  a banner on the POS dashboard until turned off here
//   mode 'once'    a toast on each staff login until they close it; closing
//                  is recorded by the POS in announcementReads_POS
//   allStores      every store, including ones opened later; otherwise
//                  only storeIds (one or several company_ids)
//   revision       bumped when the text changes or on "send again", so a
//                  "once" announcement shows to everyone again
//
// The admin is LIVE-only, so "seen by" counts only LIVE POS logins.

import { ObjectId } from 'mongodb';
import { COLLECTIONS } from './mongo';
import { getStores } from './stores';

export const MAX_MESSAGE = 1000;
const MODES = new Set(['pinned', 'once']);

export class AnnouncementInputError extends Error {}

/** Validates the parts of an announcement present in `input`; throws AnnouncementInputError. */
async function validate(db, input, { partial }) {
  const out = {};

  if (!partial || input.message !== undefined) {
    if (typeof input.message !== 'string') throw new AnnouncementInputError('Type a message.');
    const message = input.message.replace(/\r\n/g, '\n').trim();
    if (!message) throw new AnnouncementInputError('Type a message.');
    if (message.length > MAX_MESSAGE) throw new AnnouncementInputError(`Keep the message under ${MAX_MESSAGE} characters.`);
    out.message = message;
  }

  if (!partial || input.mode !== undefined) {
    if (!MODES.has(input.mode)) throw new AnnouncementInputError('Choose "Pinned" or "Show once".');
    out.mode = input.mode;
  }

  if (!partial || input.allStores !== undefined || input.storeIds !== undefined) {
    if (input.allStores === true) {
      out.allStores = true;
      out.storeIds = [];
    } else {
      const ids = Array.isArray(input.storeIds) ? [...new Set(input.storeIds.map(Number))] : [];
      if (!ids.length) throw new AnnouncementInputError('Pick at least one store, or "All stores".');
      const known = new Set((await getStores(db)).map((s) => s.companyId));
      if (!ids.every((id) => Number.isInteger(id) && known.has(id))) {
        throw new AnnouncementInputError('One of the picked stores no longer exists — reload and try again.');
      }
      out.allStores = false;
      out.storeIds = ids.sort((a, b) => a - b);
    }
  }

  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') throw new AnnouncementInputError('Invalid on/off value.');
    out.active = input.active;
  }

  return out;
}

const toObjectId = (id) => (ObjectId.isValid(id) && String(new ObjectId(id)) === String(id) ? new ObjectId(id) : null);

/** Every announcement, newest first, with store names and "seen by" counts. */
export async function listAnnouncements(db) {
  const [docs, stores, reads] = await Promise.all([
    db.collection(COLLECTIONS.ANNOUNCEMENTS).find({}).sort({ createdAt: -1 }).limit(500).toArray(),
    getStores(db),
    db.collection(COLLECTIONS.ANNOUNCEMENT_READS)
      .aggregate([
        { $match: { env: 'LIVE' } },
        { $group: { _id: { a: '$announcementId', r: '$revision' }, n: { $sum: 1 } } },
      ])
      .toArray(),
  ]);
  const names = new Map(stores.map((s) => [s.companyId, s.name]));
  const seen = new Map(reads.map((r) => [`${r._id.a}:${r._id.r}`, r.n]));

  return docs.map((d) => {
    const id = String(d._id);
    const revision = d.revision ?? 1;
    return {
      id,
      message: d.message,
      mode: d.mode,
      allStores: !!d.allStores,
      storeIds: d.storeIds ?? [],
      stores: d.allStores ? 'All stores' : (d.storeIds ?? []).map((sid) => names.get(sid) ?? `Store #${sid}`).join(', '),
      active: !!d.active,
      revision,
      seenBy: d.mode === 'once' ? seen.get(`${id}:${revision}`) ?? 0 : null,
      createdAt: d.createdAt ?? null,
      createdBy: d.createdBy ?? null,
      updatedAt: d.updatedAt ?? null,
      updatedBy: d.updatedBy ?? null,
    };
  });
}

export async function createAnnouncement(db, input, username) {
  const fields = await validate(db, input, { partial: false });
  const now = new Date();
  const doc = {
    ...fields,
    active: fields.active ?? true,
    revision: 1,
    createdAt: now,
    createdBy: username,
    updatedAt: now,
    updatedBy: username,
  };
  const { insertedId } = await db.collection(COLLECTIONS.ANNOUNCEMENTS).insertOne(doc);
  return String(insertedId);
}

/**
 * Partial update. `resend: true` shows a "once" announcement to everyone
 * again (and turns it on). Returns false if it doesn't exist.
 */
export async function updateAnnouncement(db, id, input, username) {
  const _id = toObjectId(id);
  if (!_id) return false;
  const col = db.collection(COLLECTIONS.ANNOUNCEMENTS);
  const current = await col.findOne({ _id });
  if (!current) return false;

  const fields = await validate(db, input, { partial: true });
  const textChanged = fields.message !== undefined && fields.message !== current.message;
  const resend = input.resend === true;
  if (resend) fields.active = true;

  await col.updateOne(
    { _id },
    {
      $set: { ...fields, updatedAt: new Date(), updatedBy: username },
      ...((textChanged || resend) && { $inc: { revision: 1 } }),
    },
  );
  return true;
}

export async function deleteAnnouncement(db, id) {
  const _id = toObjectId(id);
  if (!_id) return false;
  const { deletedCount } = await db.collection(COLLECTIONS.ANNOUNCEMENTS).deleteOne({ _id });
  return deletedCount === 1;
}
