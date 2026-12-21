import katex from 'katex';

export type MathSegment =
  | { type: 'text'; value: string }
  | { type: 'inline'; value: string; raw: string; start: number; end: number }
  | { type: 'display'; value: string; raw: string; start: number; end: number };

export interface UnclosedDelimiter {
  delimiter: '$' | '$$';
  index: number;
}

export interface MathParseResult {
  segments: MathSegment[];
  unclosed: UnclosedDelimiter[];
}

export interface MathValidationIssue {
  kind: 'unclosed-delimiter' | 'empty-math' | 'katex-error';
  message: string;
  start: number;
  end: number;
  raw: string;
}

export class MathValidationError extends Error {
  readonly issues: readonly MathValidationIssue[];

  constructor(message: string, issues: readonly MathValidationIssue[]) {
    super(message);
    this.name = 'MathValidationError';
    this.issues = issues;
  }
}

export function escapeHtml(text: string): string {
  if (typeof text !== 'string') return '';
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function countPrecedingBackslashes(input: string, index: number): number {
  let count = 0;
  let pos = index - 1;
  while (pos >= 0 && input[pos] === '\\') {
    count += 1;
    pos -= 1;
  }
  return count;
}

function isEscapedAt(input: string, index: number): boolean {
  return countPrecedingBackslashes(input, index) % 2 === 1;
}

const TEXT_MODE_COMMANDS: ReadonlySet<string> = new Set([
  'text',
  'textbf',
  'textit',
  'textrm',
  'textsf',
  'texttt',
  'textnormal',
  'textmd',
  'textup',
  'hbox',
  'mbox',
  'emph',
  'fbox',
]);

type InlineScanFrame =
  | { kind: 'text'; braceDepth: number }
  | { kind: 'math'; braceDepth: number };

function findInlineMathClose(input: string, contentStart: number): number {
  const len = input.length;
  const stack: InlineScanFrame[] = [];
  let j = contentStart;

  while (j < len) {
    const ch = input[j];

    if (ch === '\\' && !isEscapedAt(input, j)) {
      let cmdEnd = j + 1;
      while (cmdEnd < len) {
        const code = input.charCodeAt(cmdEnd);
        const isAsciiLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
        if (!isAsciiLetter) break;
        cmdEnd += 1;
      }

      if (cmdEnd > j + 1) {
        const cmd = input.slice(j + 1, cmdEnd);
        if (TEXT_MODE_COMMANDS.has(cmd)) {
          let bracePos = cmdEnd;
          while (bracePos < len && (input[bracePos] === ' ' || input[bracePos] === '\t')) {
            bracePos += 1;
          }
          if (bracePos < len && input[bracePos] === '{') {
            stack.push({ kind: 'text', braceDepth: 1 });
            j = bracePos + 1;
            continue;
          }
        }
        j = cmdEnd;
        continue;
      }

      j += j + 1 < len ? 2 : 1;
      continue;
    }

    const top = stack[stack.length - 1];

    if (!top) {
      if (ch === '$' && !isEscapedAt(input, j)) {
        return j;
      }
      j += 1;
      continue;
    }

    if (top.kind === 'text') {
      if (ch === '{' && !isEscapedAt(input, j)) {
        top.braceDepth += 1;
      } else if (ch === '}' && !isEscapedAt(input, j)) {
        top.braceDepth -= 1;
        if (top.braceDepth === 0) {
          stack.pop();
        }
      } else if (ch === '$' && !isEscapedAt(input, j)) {
        stack.push({ kind: 'math', braceDepth: 0 });
      }
      j += 1;
      continue;
    }

    if (ch === '{' && !isEscapedAt(input, j)) {
      top.braceDepth += 1;
    } else if (ch === '}' && !isEscapedAt(input, j)) {
      if (top.braceDepth === 0) {
        return -1;
      }
      top.braceDepth -= 1;
    } else if (ch === '$' && !isEscapedAt(input, j)) {
      stack.pop();
    }

    j += 1;
  }

  return -1;
}

/**
 * Pure scanner for prose containing inline `$...$` and display `$$...$$` math.
 * - Handles escaped `\$` cleanly (literal `$` in text, literal `\$` preserved inside math).
 * - Preserves nested `$...$` inside text-mode commands (`\text{...}`, `\textbf{...}`, etc.).
 * - Never throws on unclosed delimiters; unclosed delimiters fall back to plain text
 *   while recording diagnostics in `unclosed` for strict validation.
 */
export function parseMathSegmentsWithDiagnostics(input: unknown): MathParseResult {
  if (typeof input !== 'string' || input.length === 0) {
    return { segments: [], unclosed: [] };
  }

  const segments: MathSegment[] = [];
  const unclosed: UnclosedDelimiter[] = [];
  let textBuffer = '';

  const flushText = (): void => {
    if (textBuffer.length > 0) {
      segments.push({ type: 'text', value: textBuffer });
      textBuffer = '';
    }
  };

  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    // Outside math mode: handle escaped dollar `\$` (odd number of backslashes before `$`).
    if (ch === '\\' && i + 1 < len && input[i + 1] === '$' && countPrecedingBackslashes(input, i + 1) % 2 === 1) {
      textBuffer += '$';
      i += 2;
      continue;
    }

    if (ch === '$' && !isEscapedAt(input, i)) {
      const isDisplay = i + 1 < len && input[i + 1] === '$';
      if (isDisplay) {
        const contentStart = i + 2;
        let closeIdx = -1;
        let j = contentStart;
        while (j + 1 < len) {
          if (input[j] === '$' && input[j + 1] === '$' && !isEscapedAt(input, j)) {
            closeIdx = j;
            break;
          }
          j += 1;
        }

        if (closeIdx === -1) {
          unclosed.push({ delimiter: '$$', index: i });
          textBuffer += input.slice(i, i + 2);
          i += 2;
          continue;
        }

        flushText();
        const end = closeIdx + 2;
        segments.push({
          type: 'display',
          value: input.slice(contentStart, closeIdx),
          raw: input.slice(i, end),
          start: i,
          end,
        });
        i = end;
        continue;
      }

      // Inline `$...$`
      const contentStart = i + 1;
      const closeIdx = findInlineMathClose(input, contentStart);

      if (closeIdx === -1) {
        unclosed.push({ delimiter: '$', index: i });
        textBuffer += '$';
        i += 1;
        continue;
      }

      flushText();
      const end = closeIdx + 1;
      segments.push({
        type: 'inline',
        value: input.slice(contentStart, closeIdx),
        raw: input.slice(i, end),
        start: i,
        end,
      });
      i = end;
      continue;
    }

    textBuffer += ch;
    i += 1;
  }

  flushText();
  return { segments, unclosed };
}

export function parseMathSegments(input: unknown): MathSegment[] {
  return parseMathSegmentsWithDiagnostics(input).segments;
}

/**
 * Runtime math renderer: fails closed on invalid LaTeX or untrusted input,
 * returning escaped plain text instead of throwing.
 */
export function renderMathTextToHtml(input: unknown): string {
  if (typeof input !== 'string' || input.length === 0) {
    return '';
  }

  const segments = parseMathSegments(input);
  let html = '';

  for (const seg of segments) {
    if (seg.type === 'text') {
      html += escapeHtml(seg.value);
      continue;
    }

    try {
      html += katex.renderToString(seg.value, {
        displayMode: seg.type === 'display',
        throwOnError: true,
        strict: false,
      });
    } catch {
      html += escapeHtml(seg.raw);
    }
  }

  return html;
}

/**
 * Non-throwing strict-mode math diagnostic inspector.
 * Checks for unclosed delimiters, empty math blocks, and KaTeX strict-mode errors.
 */
export function getMathValidationIssues(input: unknown): MathValidationIssue[] {
  if (typeof input !== 'string') {
    return [
      {
        kind: 'katex-error',
        message: 'Math input must be a string',
        start: 0,
        end: 0,
        raw: '',
      },
    ];
  }

  const { segments, unclosed } = parseMathSegmentsWithDiagnostics(input);
  const issues: MathValidationIssue[] = [];

  for (const u of unclosed) {
    issues.push({
      kind: 'unclosed-delimiter',
      message: `Unclosed math delimiter "${u.delimiter}" at offset ${u.index}`,
      start: u.index,
      end: u.index + u.delimiter.length,
      raw: input.slice(u.index),
    });
  }

  for (const seg of segments) {
    if (seg.type === 'text') continue;

    if (seg.value.trim().length === 0) {
      issues.push({
        kind: 'empty-math',
        message: `Empty math expression ${seg.raw} at offset ${seg.start}`,
        start: seg.start,
        end: seg.end,
        raw: seg.raw,
      });
      continue;
    }

    try {
      katex.renderToString(seg.value, {
        displayMode: seg.type === 'display',
        throwOnError: true,
        strict: 'error',
      });
    } catch (err) {
      const delimiterLen = seg.type === 'display' ? 2 : 1;
      const errPos =
        err && typeof err === 'object' && 'position' in err && typeof err.position === 'number'
          ? seg.start + delimiterLen + err.position
          : seg.start;
      const msg = err instanceof Error ? err.message : String(err);
      issues.push({
        kind: 'katex-error',
        message: `${msg} (at offset ${errPos} in "${seg.raw}")`,
        start: errPos,
        end: seg.end,
        raw: seg.raw,
      });
    }
  }

  return issues;
}

/**
 * Strict validator for curriculum authoring and pack build checks.
 * Throws `MathValidationError` with exact offset details on any invalid math.
 */
export function validateMathTextStrict(input: unknown, contextLabel = 'math text'): void {
  const issues = getMathValidationIssues(input);
  if (issues.length > 0) {
    const summary = issues.map((issue) => issue.message).join('; ');
    throw new MathValidationError(`Invalid LaTeX in ${contextLabel}: ${summary}`, issues);
  }
}

/**
 * Computes a proportional font-size scale factor in [minScale, 1] so wide
 * display math fits inside its container width without horizontal scrolling
 * or clipping. Applies a slight 0.98 margin to prevent subpixel rounding overflow.
 * Fails closed to 1 on invalid, non-positive, or non-finite inputs.
 */
export function computeFitFontScale(
  contentWidth: number,
  containerWidth: number,
  minScale = 0.45,
): number {
  if (
    typeof contentWidth !== 'number' ||
    typeof containerWidth !== 'number' ||
    !Number.isFinite(contentWidth) ||
    !Number.isFinite(containerWidth) ||
    contentWidth <= 0 ||
    containerWidth <= 0
  ) {
    return 1;
  }

  const safeMin =
    typeof minScale === 'number' && Number.isFinite(minScale) && minScale > 0 && minScale <= 1
      ? minScale
      : 0.45;

  if (contentWidth <= containerWidth) {
    return 1;
  }

  const raw = (containerWidth * 0.98) / contentWidth;
  const floored = Math.floor(raw * 1000) / 1000;
  return Math.max(safeMin, Math.min(1, floored));
}
