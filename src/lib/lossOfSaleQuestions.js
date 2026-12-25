// src/lib/lossOfSaleQuestions.js
//
// The loss of sale questionnaire: ONE set for every store, edited on the Loss of Sale page (Questions tab) and
// stored in lossOfSaleSettings { _id: 'questions', questions, version, updatedAt, updatedBy }. lucira-pos reads it
// (its lib/mongo/lossOfSale.js) and shows it on its loss of sale form; until a set is saved here it uses the same
// DEFAULT_QUESTIONS. lucira-pos keeps its own copy of these defaults and rules (lib/lossOfSale/questions.js) —
// keep both in step.
//
// A question: { id, text, type, required, options, allowOther, hidden }
//   type        'single' (pick one) | 'multiple' (pick any) | 'short' (one line) | 'long' (paragraph) | 'number'
//   options     the choices, for single/multiple
//   allowOther  adds an "Other" choice with a text box
//   hidden      no longer asked; old records keep their answers (each record stores the question text it was asked)
//
// Store, date, customer name and mobile, and the Jewelry Consultant are never questions: the POS fills them in.

export const OTHER = 'Other';
export const TYPES = ['single', 'multiple', 'short', 'long', 'number'];
export const CHOICE_TYPES = ['single', 'multiple'];
export const OTHER_TEXT_MAX = 200;
export const TEXT_MAX = { short: 200, long: 2000 };

export const DEFAULT_QUESTIONS = [
  {
    id: 'product',
    text: 'Product Name',
    type: 'single',
    required: true,
    allowOther: true,
    options: [
      'Ring', 'Earring', 'Gold Bracelet', 'Chain/ Heavy Chain', 'Pendant', 'Necklace', 'Gold Mangalsutra', 'Nose Pin',
      'Coin', 'Tanmaniya', 'Anklet', 'Mangtika', 'Gold Necklace', 'Silver Ring', 'Silver Earring', 'Bangles',
      'Plain Gold Necklace', 'Mens Gold Kada',
    ],
  },
  {
    id: 'budget',
    text: 'Customers Budget',
    type: 'single',
    required: true,
    allowOther: true,
    options: ['Below ₹10,000', '₹10,000 - ₹30000', '₹30,000–₹50,000', '50,000–₹100,000', 'Above ₹1,00,000'],
  },
  {
    id: 'reason',
    text: 'Reason',
    type: 'single',
    required: true,
    allowOther: true,
    options: [
      'Not in store stock', 'Customized Order', 'Need time', 'Casual Walk-in', 'Budget issue',
      'Looking for Natural Diamond', 'Curious about Labgrown Diamond', 'Awaiting Gold Price Reduction',
      'Design Not Preferred',
    ],
  },
  {
    id: 'plan_9_1',
    text: 'Was the 9+1 Plan pitched to the customer?',
    type: 'single',
    required: true,
    allowOther: false,
    options: ['Yes – Explained the benefits', 'No – Not pitched', 'Customer already enrolled', 'Customer not interested'],
  },
  {
    id: 'google_review',
    text: 'Was Google Review requested from the customer?',
    type: 'single',
    required: true,
    allowOther: false,
    options: ['Yes – Review requested', 'No – Review not requested', 'Customer agreed to give review', 'Customer declined'],
  },
  {
    id: 'description',
    text: 'Description',
    type: 'long',
    required: false,
    allowOther: false,
    options: [],
  },
].map((q) => ({ hidden: false, ...q }));

export const TYPE_LABELS = {
  single: 'One choice',
  multiple: 'Several choices',
  short: 'Short text',
  long: 'Paragraph',
  number: 'Number',
};

export class QuestionsInputError extends Error {}

const MAX_QUESTIONS = 40;
const MAX_OPTIONS = 60;
const MAX_TEXT = 300;
const MAX_OPTION = 200;
const ID_RE = /^[a-z0-9_]{1,40}$/;

const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'question';

/**
 * Checks a question set from the editor and returns it cleaned. A question without an id (new) gets one made from
 * its text; ids never change after that, so the POS filters and old records keep matching.
 */
export function validateQuestions(input) {
  if (!Array.isArray(input) || !input.length) throw new QuestionsInputError('Add at least one question.');
  if (input.length > MAX_QUESTIONS) throw new QuestionsInputError(`At most ${MAX_QUESTIONS} questions.`);
  // Existing ids first, so a new question never takes the id of one further down the list.
  const taken = new Set();
  for (const q of input) {
    if (typeof q?.id !== 'string' || !ID_RE.test(q.id)) continue;
    if (taken.has(q.id)) throw new QuestionsInputError('Two questions have the same id — reload the page and try again.');
    taken.add(q.id);
  }
  const out = input.map((q, i) => {
    const n = i + 1;
    const text = typeof q?.text === 'string' ? q.text.trim() : '';
    if (!text) throw new QuestionsInputError(`Question ${n} has no text.`);
    if (text.length > MAX_TEXT) throw new QuestionsInputError(`Question ${n} is too long.`);
    if (!TYPES.includes(q?.type)) throw new QuestionsInputError(`Question ${n}: pick an answer type.`);
    const choice = CHOICE_TYPES.includes(q.type);
    const allowOther = choice && !!q.allowOther;

    let options = [];
    if (choice) {
      options = (Array.isArray(q.options) ? q.options : [])
        .map((o) => (typeof o === 'string' ? o.trim() : ''))
        .filter(Boolean);
      if (!options.length && !allowOther) throw new QuestionsInputError(`Question ${n} ("${text}") needs at least one choice.`);
      if (options.length > MAX_OPTIONS) throw new QuestionsInputError(`Question ${n}: at most ${MAX_OPTIONS} choices.`);
      const seen = new Set();
      for (const o of options) {
        if (o.length > MAX_OPTION) throw new QuestionsInputError(`Question ${n}: the choice "${o.slice(0, 30)}…" is too long.`);
        const key = o.toLowerCase();
        if (seen.has(key)) throw new QuestionsInputError(`Question ${n}: "${o}" is listed twice.`);
        if (allowOther && key === OTHER.toLowerCase()) {
          throw new QuestionsInputError(`Question ${n}: remove the "${OTHER}" choice — "Allow Other" adds it, with a text box.`);
        }
        seen.add(key);
      }
    }

    let id = typeof q.id === 'string' && ID_RE.test(q.id) ? q.id : null;
    if (!id) {
      const base = slug(text);
      id = base;
      for (let k = 2; taken.has(id); k += 1) id = `${base}_${k}`;
      taken.add(id);
    }
    return { id, text, type: q.type, required: !!q.required, allowOther, options, hidden: !!q.hidden };
  });
  if (!out.some((q) => !q.hidden)) throw new QuestionsInputError('At least one question must be shown.');
  return out;
}
