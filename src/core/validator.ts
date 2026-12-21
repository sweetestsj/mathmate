import {
  AXIOM_CATEGORIES,
  AXIOM_KINDS,
  TRACK_IDS,
  type CurriculumPack,
  type Theorem,
  type TrackId,
} from './types';
import { normalizeConceptTitle } from './drilldown';
import { getMathValidationIssues, parseMathSegments, parseMathSegmentsWithDiagnostics } from './math';

export interface PackInput {
  source: string;
  pack: unknown;
}

export interface ValidationError {
  source: string;
  packId: string | null;
  theoremId: string | null;
  field: string;
  message: string;
  offset?: number;
}

export interface PackValidationResult {
  ok: boolean;
  packCount: number;
  theoremCount: number;
  errors: ValidationError[];
}

export interface AxiomPackValidationResult {
  ok: boolean;
  axiomCount: number;
  errors: ValidationError[];
}

const VALID_TRACKS: ReadonlySet<string> = new Set(TRACK_IDS);
const VALID_AXIOM_CATEGORIES: ReadonlySet<string> = new Set(AXIOM_CATEGORIES);
const VALID_AXIOM_KINDS: ReadonlySet<string> = new Set(AXIOM_KINDS);
const FORBIDDEN_IDS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
]);
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidSafeSlugId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    SAFE_ID_PATTERN.test(value) &&
    !FORBIDDEN_IDS.has(value)
  );
}

function validateMathField(
  value: unknown,
  source: string,
  packId: string | null,
  theoremId: string | null,
  field: string,
  errors: ValidationError[],
): void {
  if (!isNonEmptyString(value)) {
    errors.push({
      source,
      packId,
      theoremId,
      field,
      message: `${field} must be a non-empty string`,
    });
    return;
  }

  const issues = getMathValidationIssues(value);
  for (const issue of issues) {
    errors.push({
      source,
      packId,
      theoremId,
      field,
      message: issue.message,
      offset: issue.start,
    });
  }
}

function isValidLevelForTrack(track: TrackId, level: unknown): level is number {
  if (typeof level !== 'number' || !Number.isInteger(level)) return false;
  if (track === 'main') {
    return level >= 1 && level <= 8;
  }
  return level === 1;
}

interface IndexedTheoremEntry {
  source: string;
  packId: string;
  theorem: Theorem;
}

export function validateCurriculumPacks(
  inputs: readonly PackInput[],
): PackValidationResult {
  const errors: ValidationError[] = [];

  if (!Array.isArray(inputs) || inputs.length === 0) {
    errors.push({
      source: '<curriculum>',
      packId: null,
      theoremId: null,
      field: 'packs',
      message: 'At least one curriculum pack must be provided',
    });
    return { ok: false, packCount: 0, theoremCount: 0, errors };
  }

  const seenPackIds = new Set<string>();
  const seenSections = new Set<string>();
  const theoremById = new Map<string, IndexedTheoremEntry>();
  const validTheoremsInOrder: IndexedTheoremEntry[] = [];
  let totalTheoremsSeen = 0;

  for (const entry of inputs) {
    const source = entry?.source ?? '<unknown>';
    const rawPack = entry?.pack;

    if (!isPlainObject(rawPack)) {
      errors.push({
        source,
        packId: null,
        theoremId: null,
        field: 'pack',
        message: 'Pack root must be a JSON object',
      });
      continue;
    }

    const rawPackId = rawPack.packId;
    const packId = isNonEmptyString(rawPackId) ? rawPackId.trim() : null;
    if (!isValidSafeSlugId(rawPackId)) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: 'packId',
        message: 'packId must be a safe non-empty slug ID (alphanumeric, hyphen, underscore)',
      });
    } else if (seenPackIds.has(rawPackId)) {
      errors.push({
        source,
        packId: rawPackId,
        theoremId: null,
        field: 'packId',
        message: `Duplicate packId "${rawPackId}"`,
      });
    } else {
      seenPackIds.add(rawPackId);
    }

    const track = rawPack.track;
    const validTrack = typeof track === 'string' && VALID_TRACKS.has(track);
    if (!validTrack) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: 'track',
        message: `Invalid track "${String(track)}"`,
      });
    }

    const level = rawPack.level;
    const validLevel = validTrack && isValidLevelForTrack(track as TrackId, level);
    if (!validLevel) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: 'level',
        message:
          track === 'main'
            ? `Main track level must be an integer 1..8 (got ${String(level)})`
            : `Side track level must be 1 (got ${String(level)})`,
      });
    }

    if (validTrack && validLevel) {
      const sectionKey = `${track}:${String(level)}`;
      if (seenSections.has(sectionKey)) {
        errors.push({
          source,
          packId,
          theoremId: null,
          field: 'level',
          message: `Duplicate pack for track "${String(track)}" level ${String(level)}`,
        });
      } else {
        seenSections.add(sectionKey);
      }
    }

    if (!isNonEmptyString(rawPack.title)) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: 'title',
        message: 'Pack title must be a non-empty string',
      });
    }

    if (!Array.isArray(rawPack.theorems) || rawPack.theorems.length === 0) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: 'theorems',
        message: 'Pack theorems must be a non-empty array',
      });
      continue;
    }

    const packOrders = new Set<number>();
    const theoremCountInPack = rawPack.theorems.length;

    for (let idx = 0; idx < rawPack.theorems.length; idx += 1) {
      totalTheoremsSeen += 1;
      const rawTheorem = rawPack.theorems[idx];
      const prefix = `theorems[${idx}]`;

      if (!isPlainObject(rawTheorem)) {
        errors.push({
          source,
          packId,
          theoremId: null,
          field: prefix,
          message: 'Theorem entry must be an object',
        });
        continue;
      }

      const rawId = rawTheorem.id;
      const theoremId = isNonEmptyString(rawId) ? rawId.trim() : null;
      let idUnique = false;

      if (!isValidSafeSlugId(rawId)) {
        errors.push({
          source,
          packId,
          theoremId,
          field: `${prefix}.id`,
          message:
            'Theorem id must be a safe non-empty slug ID and cannot be a reserved Object.prototype key',
        });
      } else if (theoremById.has(rawId)) {
        errors.push({
          source,
          packId,
          theoremId: rawId,
          field: 'id',
          message: `Duplicate theorem id "${rawId}"`,
        });
      } else {
        idUnique = true;
      }

      if (validTrack && rawTheorem.track !== track) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'track',
          message: `Theorem track "${String(rawTheorem.track)}" does not match pack track "${String(track)}"`,
        });
      }

      if (validLevel && rawTheorem.level !== level) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'level',
          message: `Theorem level ${String(rawTheorem.level)} does not match pack level ${String(level)}`,
        });
      }

      const order = rawTheorem.order;
      if (typeof order !== 'number' || !Number.isInteger(order) || order < 1) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'order',
          message: `Theorem order must be a positive integer >= 1 (got ${String(order)})`,
        });
      } else if (order > theoremCountInPack) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'order',
          message: `Theorem order ${order} exceeds pack size ${theoremCountInPack} (must be contiguous 1..${theoremCountInPack})`,
        });
      } else if (packOrders.has(order)) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'order',
          message: `Duplicate order ${order} within pack "${packId ?? source}"`,
        });
      } else {
        packOrders.add(order);
      }

      validateMathField(rawTheorem.title, source, packId, theoremId, 'title', errors);

      if (
        !Array.isArray(rawTheorem.tags) ||
        rawTheorem.tags.length === 0 ||
        !rawTheorem.tags.every((tag) => isNonEmptyString(tag))
      ) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'tags',
          message: 'tags must be a non-empty array of non-empty strings',
        });
      }

      const prereqSeen = new Set<string>();
      if (
        !Array.isArray(rawTheorem.prerequisites) ||
        !rawTheorem.prerequisites.every((p) => isNonEmptyString(p))
      ) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'prerequisites',
          message: 'prerequisites must be an array of non-empty theorem ID strings',
        });
      } else {
        for (const p of rawTheorem.prerequisites) {
          if (prereqSeen.has(p)) {
            errors.push({
              source,
              packId,
              theoremId,
              field: 'prerequisites',
              message: `Duplicate prerequisite "${p}"`,
            });
          }
          prereqSeen.add(p);
        }
      }

      validateMathField(rawTheorem.statement, source, packId, theoremId, 'statement', errors);

      if (!Array.isArray(rawTheorem.definitions)) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'definitions',
          message: 'definitions must be an array of { term, body } objects',
        });
      } else {
        for (let dIdx = 0; dIdx < rawTheorem.definitions.length; dIdx += 1) {
          const def = rawTheorem.definitions[dIdx];
          if (!isPlainObject(def)) {
            errors.push({
              source,
              packId,
              theoremId,
              field: `definitions[${dIdx}]`,
              message: 'Definition entry must be an object',
            });
            continue;
          }
          validateMathField(
            def.term,
            source,
            packId,
            theoremId,
            `definitions[${dIdx}].term`,
            errors,
          );
          validateMathField(
            def.body,
            source,
            packId,
            theoremId,
            `definitions[${dIdx}].body`,
            errors,
          );
        }
      }

      if (!Array.isArray(rawTheorem.hints) || rawTheorem.hints.length !== 3) {
        errors.push({
          source,
          packId,
          theoremId,
          field: 'hints',
          message: 'hints must be a tuple of exactly 3 non-empty strings',
        });
      } else {
        for (let hIdx = 0; hIdx < 3; hIdx += 1) {
          validateMathField(
            rawTheorem.hints[hIdx],
            source,
            packId,
            theoremId,
            `hints[${hIdx}]`,
            errors,
          );
        }
      }

      validateMathField(rawTheorem.proof, source, packId, theoremId, 'proof', errors);
      if (rawTheorem.examProof !== undefined) {
        validateMathField(rawTheorem.examProof, source, packId, theoremId, 'examProof', errors);
        validateNoRawMarkdownBold(
          rawTheorem.examProof,
          source,
          packId,
          theoremId,
          'examProof',
          errors,
        );
        validateNoUnrenderedDollar(
          rawTheorem.examProof,
          source,
          packId,
          theoremId,
          'examProof',
          errors,
        );
      }
      validateMathField(rawTheorem.takeaway, source, packId, theoremId, 'takeaway', errors);

      if (idUnique && theoremId && validTrack && validLevel && typeof order === 'number' && Number.isInteger(order)) {
        const indexedEntry: IndexedTheoremEntry = {
          source,
          packId: packId ?? source,
          theorem: rawTheorem as unknown as Theorem,
        };
        theoremById.set(theoremId, indexedEntry);
        validTheoremsInOrder.push(indexedEntry);
      }
    }

    // Verify contiguous 1..N ordering within pack
    for (let expected = 1; expected <= theoremCountInPack; expected += 1) {
      if (!packOrders.has(expected)) {
        errors.push({
          source,
          packId,
          theoremId: null,
          field: 'order',
          message: `Missing order ${expected} in contiguous 1..${theoremCountInPack} sequence`,
        });
      }
    }
  }

  // Validate prerequisite references, same-pack ordering, and cycle-free DAG
  for (const entry of validTheoremsInOrder) {
    const { source, packId, theorem } = entry;
    if (!Array.isArray(theorem.prerequisites)) continue;

    for (const prereqId of theorem.prerequisites) {
      if (typeof prereqId !== 'string') continue;
      if (prereqId === theorem.id) {
        errors.push({
          source,
          packId,
          theoremId: theorem.id,
          field: 'prerequisites',
          message: `Theorem "${theorem.id}" cannot list itself as a prerequisite`,
        });
        continue;
      }

      const target = theoremById.get(prereqId);
      if (!target) {
        errors.push({
          source,
          packId,
          theoremId: theorem.id,
          field: 'prerequisites',
          message: `Prerequisite "${prereqId}" does not exist`,
        });
        continue;
      }

      if (
        target.theorem.track === theorem.track &&
        target.theorem.level === theorem.level &&
        target.theorem.order >= theorem.order
      ) {
        errors.push({
          source,
          packId,
          theoremId: theorem.id,
          field: 'prerequisites',
          message: `Same-pack prerequisite "${prereqId}" (order ${target.theorem.order}) must precede "${theorem.id}" (order ${theorem.order})`,
        });
      }
    }
  }

  // Global cycle detection (3-color DFS across prerequisite edges)
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const reportedCycles = new Set<string>();

  function dfs(id: string): void {
    color.set(id, 1);
    stack.push(id);

    const entry = theoremById.get(id);
    if (entry && Array.isArray(entry.theorem.prerequisites)) {
      for (const prereqId of entry.theorem.prerequisites) {
        if (typeof prereqId !== 'string' || prereqId === id) continue;
        if (!theoremById.has(prereqId)) continue;

        const prereqColor = color.get(prereqId) ?? 0;
        if (prereqColor === 1) {
          const cycleStart = stack.indexOf(prereqId);
          const cycleNodes = [...stack.slice(cycleStart), prereqId];
          const signature = [...cycleNodes].sort().join('->');
          if (!reportedCycles.has(signature)) {
            reportedCycles.add(signature);
            errors.push({
              source: entry.source,
              packId: entry.packId,
              theoremId: id,
              field: 'prerequisites',
              message: `Prerequisite cycle detected: ${cycleNodes.join(' -> ')}`,
            });
          }
        } else if (prereqColor === 0) {
          dfs(prereqId);
        }
      }
    }

    stack.pop();
    color.set(id, 2);
  }

  for (const entry of validTheoremsInOrder) {
    const id = entry.theorem.id;
    if ((color.get(id) ?? 0) === 0) {
      dfs(id);
    }
  }

  return {
    ok: errors.length === 0,
    packCount: inputs.length,
    theoremCount: totalTheoremsSeen,
    errors,
  };
}

export function validateCurriculum(packs: readonly CurriculumPack[]): PackValidationResult {
  return validateCurriculumPacks(
    packs.map((pack, idx) => ({
      source: pack?.packId ?? `pack-${idx}`,
      pack,
    })),
  );
}

function validateNoRawMarkdownBold(
  value: unknown,
  source: string,
  packId: string | null,
  entryId: string | null,
  field: string,
  errors: ValidationError[],
): void {
  if (typeof value !== 'string' || !value.includes('**')) return;
  const segments = parseMathSegments(value);
  for (const seg of segments) {
    if (seg.type === 'text' && seg.value.includes('**')) {
      errors.push({
        source,
        packId,
        theoremId: entryId,
        field,
        message: `${field} contains raw Markdown "**" token in non-math prose`,
      });
      return;
    }
  }
}

function validateNoUnrenderedDollar(
  value: unknown,
  source: string,
  packId: string | null,
  entryId: string | null,
  field: string,
  errors: ValidationError[],
): void {
  if (typeof value !== 'string' || !value.includes('$')) return;
  const { segments, unclosed } = parseMathSegmentsWithDiagnostics(value);
  if (unclosed.length > 0) return;
  for (const seg of segments) {
    if (seg.type === 'text' && seg.value.includes('$')) {
      errors.push({
        source,
        packId,
        theoremId: entryId,
        field,
        message: `${field} contains unrendered "$" token outside math mode`,
      });
      return;
    }
  }
}

export function validateAxiomsPack(
  input: unknown,
  source = 'packs/axioms.json',
): AxiomPackValidationResult {
  const errors: ValidationError[] = [];

  if (!isPlainObject(input)) {
    errors.push({
      source,
      packId: null,
      theoremId: null,
      field: 'pack',
      message: 'Axioms pack root must be a JSON object',
    });
    return { ok: false, axiomCount: 0, errors };
  }

  const rawPackId = input.packId;
  const packId = isNonEmptyString(rawPackId) ? rawPackId.trim() : null;
  if (!isValidSafeSlugId(rawPackId)) {
    errors.push({
      source,
      packId,
      theoremId: null,
      field: 'packId',
      message: 'packId must be a safe non-empty slug ID (alphanumeric, hyphen, underscore)',
    });
  }

  if (!isNonEmptyString(input.title)) {
    errors.push({
      source,
      packId,
      theoremId: null,
      field: 'title',
      message: 'Axioms pack title must be a non-empty string',
    });
  } else {
    validateNoRawMarkdownBold(input.title, source, packId, null, 'title', errors);
  }

  if (!Array.isArray(input.axioms) || input.axioms.length === 0) {
    errors.push({
      source,
      packId,
      theoremId: null,
      field: 'axioms',
      message: 'axioms must be a non-empty array',
    });
    return { ok: false, axiomCount: 0, errors };
  }

  const seenIds = new Set<string>();
  const seenOrders = new Set<number>();
  const seenNormalizedTerms = new Map<string, string>();
  const count = input.axioms.length;

  for (let idx = 0; idx < count; idx += 1) {
    const rawAxiom = input.axioms[idx];
    const prefix = `axioms[${idx}]`;

    if (!isPlainObject(rawAxiom)) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: prefix,
        message: 'Axiom entry must be an object',
      });
      continue;
    }

    const rawId = rawAxiom.id;
    const axiomId = isNonEmptyString(rawId) ? rawId.trim() : null;
    if (!isValidSafeSlugId(rawId)) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: `${prefix}.id`,
        message:
          'Axiom id must be a safe non-empty slug ID and cannot be a reserved Object.prototype key',
      });
    } else if (seenIds.has(rawId)) {
      errors.push({
        source,
        packId,
        theoremId: rawId,
        field: 'id',
        message: `Duplicate axiom id "${rawId}"`,
      });
    } else {
      seenIds.add(rawId);
    }

    if (typeof rawAxiom.category !== 'string' || !VALID_AXIOM_CATEGORIES.has(rawAxiom.category)) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'category',
        message: `Invalid axiom category "${String(rawAxiom.category)}"`,
      });
    }

    if (typeof rawAxiom.kind !== 'string' || !VALID_AXIOM_KINDS.has(rawAxiom.kind)) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'kind',
        message: `Invalid axiom kind "${String(rawAxiom.kind)}" (expected "axiom" or "definition")`,
      });
    }

    const order = rawAxiom.order;
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 1) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'order',
        message: `Axiom order must be a positive integer >= 1 (got ${String(order)})`,
      });
    } else if (order > count) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'order',
        message: `Axiom order ${order} exceeds pack size ${count} (must be contiguous 1..${count})`,
      });
    } else if (seenOrders.has(order)) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'order',
        message: `Duplicate axiom order ${order}`,
      });
    } else {
      seenOrders.add(order);
    }

    const localTerms = new Set<string>();
    const registerTerm = (rawTerm: unknown, field: string): void => {
      if (!isNonEmptyString(rawTerm)) return;
      const norm = normalizeConceptTitle(rawTerm);
      if (norm.length === 0) return;
      if (localTerms.has(norm)) {
        errors.push({
          source,
          packId,
          theoremId: axiomId,
          field,
          message: `Duplicate normalized term/alias "${rawTerm}" within axiom "${axiomId ?? prefix}"`,
        });
        return;
      }
      localTerms.add(norm);
      const existingOwner = seenNormalizedTerms.get(norm);
      if (existingOwner && existingOwner !== axiomId) {
        errors.push({
          source,
          packId,
          theoremId: axiomId,
          field,
          message: `Normalized term/alias "${norm}" collides with axiom "${existingOwner}"`,
        });
      } else if (axiomId) {
        seenNormalizedTerms.set(norm, axiomId);
      }
    };

    validateMathField(rawAxiom.title, source, packId, axiomId, 'title', errors);
    validateNoRawMarkdownBold(rawAxiom.title, source, packId, axiomId, 'title', errors);
    registerTerm(rawAxiom.title, 'title');

    if (!Array.isArray(rawAxiom.aliases)) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'aliases',
        message: 'aliases must be an array of non-empty strings',
      });
    } else {
      for (let aIdx = 0; aIdx < rawAxiom.aliases.length; aIdx += 1) {
        const alias = rawAxiom.aliases[aIdx];
        const field = `aliases[${aIdx}]`;
        validateMathField(alias, source, packId, axiomId, field, errors);
        validateNoRawMarkdownBold(alias, source, packId, axiomId, field, errors);
        registerTerm(alias, field);
      }
    }

    validateMathField(rawAxiom.statement, source, packId, axiomId, 'statement', errors);
    validateNoRawMarkdownBold(rawAxiom.statement, source, packId, axiomId, 'statement', errors);

    validateMathField(rawAxiom.intuition, source, packId, axiomId, 'intuition', errors);
    validateNoRawMarkdownBold(rawAxiom.intuition, source, packId, axiomId, 'intuition', errors);

    if (
      !Array.isArray(rawAxiom.tags) ||
      rawAxiom.tags.length === 0 ||
      !rawAxiom.tags.every((tag) => isNonEmptyString(tag))
    ) {
      errors.push({
        source,
        packId,
        theoremId: axiomId,
        field: 'tags',
        message: 'tags must be a non-empty array of non-empty strings',
      });
    }
  }

  for (let expected = 1; expected <= count; expected += 1) {
    if (!seenOrders.has(expected)) {
      errors.push({
        source,
        packId,
        theoremId: null,
        field: 'order',
        message: `Missing order ${expected} in contiguous 1..${count} sequence`,
      });
    }
  }

  return {
    ok: errors.length === 0,
    axiomCount: count,
    errors,
  };
}
