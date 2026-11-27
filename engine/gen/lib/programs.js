// What the engine knows about program packs. Only the IB MYP pack exists so
// far; every other program is the general track, built from the school's own
// files. These lists are the IB's public MYP vocabulary (never strand wording,
// which is in the licensed subject guides).
'use strict';

// Words that belong to the IB, and must never appear in a non-IB school's
// work unless the school wrote them in its own files.
const IB_ONLY_TERMS = [
  /statement of inquiry/i, /global contexts?\b/i, /key concepts?\b/i, /related concepts?\b/i,
  /approaches to learning/i, /\bATL\b/, /\bGRASPS?\b/, /\bMYP\b/, /international baccalaureate/i,
  /learner profile/i, /service as action/i,
];

const KEY_CONCEPTS = ['aesthetics', 'change', 'communication', 'communities', 'connections', 'creativity',
  'culture', 'development', 'form', 'global interactions', 'identity', 'logic', 'perspective',
  'relationships', 'systems', 'time, place and space'];

const GLOBAL_CONTEXTS = ['identities and relationships', 'orientation in space and time',
  'personal and cultural expression', 'scientific and technical innovation',
  'globalization and sustainability', 'fairness and development'];

// The subject groups in tracks/ib/criteria/ (one file each).
const PACK_GROUPS = ['arts', 'design', 'individuals_and_societies', 'language_acquisition',
  'language_and_literature', 'mathematics', 'physical_and_health_education', 'sciences'];

module.exports = { IB_ONLY_TERMS, KEY_CONCEPTS, GLOBAL_CONTEXTS, PACK_GROUPS };
