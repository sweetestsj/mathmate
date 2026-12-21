import { describe, expect, it } from 'vitest';
import {
  MathValidationError,
  computeFitFontScale,
  getMathValidationIssues,
  parseMathSegments,
  parseMathSegmentsWithDiagnostics,
  renderMathTextToHtml,
  validateMathTextStrict,
} from '../../src/core/math';

describe('math segmenter and KaTeX helpers', () => {
  it('parses inline, display, and adjacent math expressions accurately', () => {
    const input = 'Let $x \\in \\mathbb{R}$ and $y > 0$. Then $$x^2 + y^2 > 0.$$ Adjacent $a$$b$.';
    const segments = parseMathSegments(input);
    expect(segments).toEqual([
      { type: 'text', value: 'Let ' },
      { type: 'inline', value: 'x \\in \\mathbb{R}', raw: '$x \\in \\mathbb{R}$', start: 4, end: 22 },
      { type: 'text', value: ' and ' },
      { type: 'inline', value: 'y > 0', raw: '$y > 0$', start: 27, end: 34 },
      { type: 'text', value: '. Then ' },
      { type: 'display', value: 'x^2 + y^2 > 0.', raw: '$$x^2 + y^2 > 0.$$', start: 41, end: 59 },
      { type: 'text', value: ' Adjacent ' },
      { type: 'inline', value: 'a', raw: '$a$', start: 69, end: 72 },
      { type: 'inline', value: 'b', raw: '$b$', start: 72, end: 75 },
      { type: 'text', value: '.' },
    ]);
  });

  it('handles escaped dollar signs in prose and inside math cleanly', () => {
    const prose = parseMathSegments('Tickets cost \\$5 and \\$10 today.');
    expect(prose).toEqual([{ type: 'text', value: 'Tickets cost $5 and $10 today.' }]);
    expect(getMathValidationIssues('Tickets cost \\$5 and \\$10 today.')).toEqual([]);

    const insideMath = parseMathSegments('Total is $\\$5 + \\$10$.');
    expect(insideMath).toEqual([
      { type: 'text', value: 'Total is ' },
      { type: 'inline', value: '\\$5 + \\$10', raw: '$\\$5 + \\$10$', start: 9, end: 21 },
      { type: 'text', value: '.' },
    ]);
    expect(() => validateMathTextStrict('Total is $\\$5 + \\$10$.')).not.toThrow();

    // Two backslashes before `$` means literal backslash followed by math delimiter
    const doubleBackslash = parseMathSegments('\\\\$x$');
    expect(doubleBackslash).toEqual([
      { type: 'text', value: '\\\\' },
      { type: 'inline', value: 'x', raw: '$x$', start: 2, end: 5 },
    ]);
  });

  it('never throws on unclosed delimiters and degrades to text in runtime', () => {
    const inlineUnclosed = parseMathSegmentsWithDiagnostics('Suppose $x > 0 for all x.');
    expect(inlineUnclosed.unclosed).toEqual([{ delimiter: '$', index: 8 }]);
    expect(inlineUnclosed.segments).toEqual([{ type: 'text', value: 'Suppose $x > 0 for all x.' }]);

    const displayUnclosed = parseMathSegmentsWithDiagnostics('Compute $$\\frac{1}{2}');
    expect(displayUnclosed.unclosed).toEqual([{ delimiter: '$$', index: 8 }]);
    expect(displayUnclosed.segments).toEqual([{ type: 'text', value: 'Compute $$\\frac{1}{2}' }]);

    expect(() => renderMathTextToHtml('Suppose $x > 0 <script>')).not.toThrow();
    expect(renderMathTextToHtml('Suppose $x > 0 <script>')).toBe(
      'Suppose $x &gt; 0 &lt;script&gt;',
    );
    expect(renderMathTextToHtml('$$$')).toBe('$$$');
    expect(renderMathTextToHtml('$$unclosed and $x$')).toContain('class="katex"');
    expect(parseMathSegments('$$a\\\\$$')).toEqual([
      { type: 'display', value: 'a\\\\', raw: '$$a\\\\$$', start: 0, end: 7 },
    ]);
    expect(renderMathTextToHtml(null)).toBe('');
    expect(parseMathSegments(undefined)).toEqual([]);
  });

  it('renders valid KaTeX and fails closed on broken LaTeX at runtime', () => {
    const okHtml = renderMathTextToHtml('For $x \\ge 0$, $$\\sqrt{x^2} = x.$$');
    expect(okHtml).toContain('class="katex"');
    expect(okHtml).toContain('class="katex-display"');
    expect(okHtml).not.toContain('katex-error');

    const badHtml = renderMathTextToHtml('Broken $\\definitelyNotACommand{x}$ and <tag>.');
    expect(badHtml).toContain('$\\definitelyNotACommand{x}$');
    expect(badHtml).toContain('&lt;tag&gt;');
    expect(badHtml).not.toContain('katex-error');
  });

  it('strict validator throws MathValidationError with exact offset locations', () => {
    expect(() =>
      validateMathTextStrict('Let $a, b \\in \\mathbb{Z}$ satisfy $$a + b = 2k.$$'),
    ).not.toThrow();

    try {
      validateMathTextStrict('Valid $x$ then $\\badcmd{1}$', 'statement');
      expect.fail('Expected validateMathTextStrict to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(MathValidationError);
      const mathErr = err as MathValidationError;
      expect(mathErr.message).toContain('statement');
      expect(mathErr.issues).toHaveLength(1);
      expect(mathErr.issues[0]?.kind).toBe('katex-error');
      expect(mathErr.issues[0]?.start).toBeGreaterThanOrEqual(15);
    }

    // Catches unclosed delimiters, empty math blocks, and strict-mode KaTeX violations
    expect(getMathValidationIssues('Missing close $x + 1')[0]?.kind).toBe('unclosed-delimiter');
    expect(getMathValidationIssues('Empty $$$$')[0]?.kind).toBe('empty-math');
    expect(getMathValidationIssues('Strict unicode $café$')[0]?.kind).toBe('katex-error');
    expect(getMathValidationIssues('Strict comment $x % comment$')[0]?.kind).toBe('katex-error');
  });

  it('preserves nested $...$ inside \\text{...} and sibling text-mode commands', () => {
    const single = '$\\text{if $n$ is odd}$';
    expect(parseMathSegments(single)).toEqual([
      { type: 'inline', value: '\\text{if $n$ is odd}', raw: single, start: 0, end: single.length },
    ]);
    expect(() => validateMathTextStrict(single)).not.toThrow();

    const multi = '$\\text{if $n$ is odd and $m$ is even}$';
    expect(parseMathSegments(multi)).toEqual([
      { type: 'inline', value: '\\text{if $n$ is odd and $m$ is even}', raw: multi, start: 0, end: multi.length },
    ]);
    expect(() => validateMathTextStrict(multi)).not.toThrow();

    const setBuilder = '$S = \\{x \\in \\mathbb{R} : \\text{if $x > 0$ then } x^2 > 0\\}$';
    expect(parseMathSegments(setBuilder)).toHaveLength(1);
    expect(() => validateMathTextStrict(setBuilder)).not.toThrow();

    const siblings = [
      '$\\textbf{bold $x > 0$}$',
      '$\\textit{italic $x$}$',
      '$\\textrm{rm $x$}$',
      '$\\textsf{sf $x$}$',
      '$\\texttt{tt $x$}$',
      '$\\textnormal{norm $x$}$',
      '$\\hbox{hbox $x$}$',
      '$\\emph{emph $x$}$',
      '$\\text {spaced $x$ and \\textbf{nested $y$}}$',
      '$\\text{cost \\$5 and $x$ plus \\{braces\\}}$',
      '$$\\text{if $n$ is odd and $m$ is even}$$',
    ];
    for (const expr of siblings) {
      expect(parseMathSegments(expr)).toHaveLength(1);
      expect(() => validateMathTextStrict(expr)).not.toThrow();
    }
  });

  it('fails closed on unclosed braces/delimiters inside math without swallowing subsequent math', () => {
    // Non-text brace error closes cleanly at `$` and preserves `$y$`
    const unclosedFrac = parseMathSegmentsWithDiagnostics('$\\frac{1}{2$ and $y$');
    expect(unclosedFrac.unclosed).toEqual([]);
    expect(unclosedFrac.segments).toEqual([
      { type: 'inline', value: '\\frac{1}{2', raw: '$\\frac{1}{2$', start: 0, end: 12 },
      { type: 'text', value: ' and ' },
      { type: 'inline', value: 'y', raw: '$y$', start: 17, end: 20 },
    ]);
    expect(getMathValidationIssues('$\\frac{1}{2$ and $y$').length).toBeGreaterThan(0);

    // Unclosed inner `$` or unclosed `\text{` brace fails safely and never swallows `$y$`
    const unclosedText = parseMathSegmentsWithDiagnostics('$\\text{unclosed $n$ and $y$');
    expect(unclosedText.unclosed).toEqual([{ delimiter: '$', index: 0 }]);
    expect(unclosedText.segments.some((s) => s.type === 'inline' && s.value === 'y')).toBe(true);
    expect(() => renderMathTextToHtml('$\\text{unclosed $n$ and $y$')).not.toThrow();

    const missingInnerClose = parseMathSegmentsWithDiagnostics('$\\text{if $n}$ and $y$');
    expect(missingInnerClose.unclosed).toEqual([{ delimiter: '$', index: 0 }]);
    expect(getMathValidationIssues('$\\text{if $n}$ and $y$').length).toBeGreaterThan(0);
    expect(() => renderMathTextToHtml('$\\text{if $n}$ and $y$')).not.toThrow();

    const unclosedInnerFrac = parseMathSegmentsWithDiagnostics('$\\text{if $\\frac{1}{2$ then}$ and $y$');
    expect(unclosedInnerFrac.unclosed).toEqual([]);
    expect(unclosedInnerFrac.segments).toEqual([
      {
        type: 'inline',
        value: '\\text{if $\\frac{1}{2$ then}',
        raw: '$\\text{if $\\frac{1}{2$ then}$',
        start: 0,
        end: 29,
      },
      { type: 'text', value: ' and ' },
      { type: 'inline', value: 'y', raw: '$y$', start: 34, end: 37 },
    ]);
    expect(getMathValidationIssues('$\\text{if $\\frac{1}{2$ then}$ and $y$').length).toBeGreaterThan(0);

    // Escaped line break `\\` before `text{` is not `\text{...}`
    const escapedBackslashBeforeText = parseMathSegmentsWithDiagnostics('$\\\\text{a $x$}$');
    expect(escapedBackslashBeforeText.segments.length).toBeGreaterThan(1);
  });

  it('computes proportional fit font scales with safety margin, clamping, and fail-closed guards', () => {
    // Fits within container (equal or smaller)
    expect(computeFitFontScale(240, 300)).toBe(1);
    expect(computeFitFontScale(300, 300)).toBe(1);

    // Slightly overflows: scales down with 0.98 safety margin rounded down to 3 decimals
    expect(computeFitFontScale(302, 300)).toBe(0.973);
    expect(computeFitFontScale(600, 300)).toBe(0.49);
    expect(computeFitFontScale(500, 290)).toBe(0.568);

    // Clamps extreme widths to minScale (default 0.45 or caller override)
    expect(computeFitFontScale(900, 300)).toBe(0.45);
    expect(computeFitFontScale(900, 300, 0.5)).toBe(0.5);

    // Invalid minScale falls back safely to 0.45
    expect(computeFitFontScale(900, 300, Number.NaN)).toBe(0.45);
    expect(computeFitFontScale(900, 300, 0)).toBe(0.45);
    expect(computeFitFontScale(900, 300, -0.2)).toBe(0.45);
    expect(computeFitFontScale(900, 300, 1.5)).toBe(0.45);

    // Fail-closed to 1 on zero, negative, NaN, or infinite widths
    expect(computeFitFontScale(0, 300)).toBe(1);
    expect(computeFitFontScale(300, 0)).toBe(1);
    expect(computeFitFontScale(-100, 300)).toBe(1);
    expect(computeFitFontScale(300, -100)).toBe(1);
    expect(computeFitFontScale(Number.NaN, 300)).toBe(1);
    expect(computeFitFontScale(300, Number.NaN)).toBe(1);
    expect(computeFitFontScale(Number.POSITIVE_INFINITY, 300)).toBe(1);
    expect(computeFitFontScale(300, Number.POSITIVE_INFINITY)).toBe(1);
    expect(computeFitFontScale(Number.NEGATIVE_INFINITY, 300)).toBe(1);
  });
});
