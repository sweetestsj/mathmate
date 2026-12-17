import { describe, expect, it } from 'vitest';
import {
  MathValidationError,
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
});
