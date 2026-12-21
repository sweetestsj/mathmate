import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { computeFitFontScale, renderMathTextToHtml } from '../core/math';

export interface MathTextProps {
  text: string;
  className?: string;
  as?: 'span' | 'div' | 'p';
  paragraphs?: boolean;
}

const MIN_FIT_FONT_SCALE = 0.45;
const ABSOLUTE_MIN_FIT_FONT_SCALE = 0.3;

function getMinFitFontScale(): number {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return MIN_FIT_FONT_SCALE;
  }
  const raw = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue('--reading-scale');
  const readingScale = Number.parseFloat(raw);
  if (!Number.isFinite(readingScale) || readingScale <= 1) {
    return MIN_FIT_FONT_SCALE;
  }
  return Math.max(
    ABSOLUTE_MIN_FIT_FONT_SCALE,
    Math.floor((MIN_FIT_FONT_SCALE / readingScale) * 1000) / 1000,
  );
}

function getAvailableWidth(displayEl: HTMLElement): number {
  const clientWidth = displayEl.clientWidth;
  if (clientWidth <= 0) return 0;
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return clientWidth;
  }
  const computed = window.getComputedStyle(displayEl);
  const padLeft = Number.parseFloat(computed.paddingLeft) || 0;
  const padRight = Number.parseFloat(computed.paddingRight) || 0;
  return Math.max(0, clientWidth - padLeft - padRight);
}

function fitDisplayElement(displayEl: HTMLElement, forceRemeasure: boolean): boolean {
  const katexEl =
    displayEl.querySelector<HTMLElement>(':scope > .katex') ??
    displayEl.querySelector<HTMLElement>('.katex');
  if (!katexEl) return false;

  const containerWidth = displayEl.clientWidth;
  const availableWidth = getAvailableWidth(displayEl);
  if (containerWidth <= 0 || availableWidth <= 0) return false;

  const widthKey = String(Math.round(availableWidth));
  const prevScaleAttr = katexEl.dataset.fitScale;
  const prevWidthKey = katexEl.dataset.fitWidth;
  const stillFits = displayEl.scrollWidth <= containerWidth + 1;

  // Idempotent fast path: skip style mutations when container width and fonts are unchanged
  if (!forceRemeasure && prevScaleAttr !== undefined && prevWidthKey === widthKey && stillFits) {
    return false;
  }

  const prevInlineFontSize = katexEl.style.fontSize;
  // Clear any prior inline scale only when actually measuring natural width
  if (prevInlineFontSize !== '') {
    katexEl.style.fontSize = '';
  }

  const rectWidth =
    typeof katexEl.getBoundingClientRect === 'function' ? katexEl.getBoundingClientRect().width : 0;
  const naturalWidth = Math.max(katexEl.scrollWidth, rectWidth);
  const minFitScale = getMinFitFontScale();
  let scale = computeFitFontScale(naturalWidth, availableWidth, minFitScale);
  let targetFontSize = scale < 1 ? `${scale}em` : '';

  if (targetFontSize !== katexEl.style.fontSize) {
    katexEl.style.fontSize = targetFontSize;
  }

  // Deterministic second safety pass if subpixel/browser minimum font rounding still overflows
  if (scale < 1 && displayEl.scrollWidth > containerWidth + 1) {
    const contentOverflow = Math.max(
      displayEl.scrollWidth - Math.max(0, containerWidth - availableWidth),
      katexEl.scrollWidth,
    );
    const actualRatio = computeFitFontScale(contentOverflow, availableWidth, minFitScale);
    const tightened = Math.max(
      minFitScale,
      Math.min(scale, Math.floor(scale * actualRatio * 1000) / 1000),
    );
    if (tightened < scale) {
      scale = tightened;
      targetFontSize = `${scale}em`;
      katexEl.style.fontSize = targetFontSize;
    }
  }

  const scaleKey = String(scale);
  let changed = false;
  if (katexEl.dataset.fitScale !== scaleKey) {
    katexEl.dataset.fitScale = scaleKey;
    changed = true;
  }
  if (katexEl.dataset.fitWidth !== widthKey) {
    katexEl.dataset.fitWidth = widthKey;
  }
  if (targetFontSize !== prevInlineFontSize) {
    changed = true;
  }
  return changed;
}

const MathBlock = memo(function MathBlock({
  text,
  className,
  as = 'span',
}: {
  text: string;
  className?: string;
  as?: 'span' | 'div' | 'p';
}) {
  const containerRef = useRef<HTMLElement | null>(null);
  const fitGenRef = useRef(0);
  // Memoized `{ __html }` object reference keeps DOM innerHTML writes idempotent when `text` is unchanged
  const markup = useMemo(() => ({ __html: renderMathTextToHtml(text) }), [text]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const displayNodes = Array.from(container.querySelectorAll<HTMLElement>('.katex-display'));
    if (displayNodes.length === 0) return;

    const myGen = ++fitGenRef.current;
    const lastWidths = new Map<HTMLElement, number>();

    const fitAll = (forceRemeasure: boolean): void => {
      if (myGen !== fitGenRef.current) return;
      if (forceRemeasure) {
        lastWidths.clear();
      }
      for (const displayEl of displayNodes) {
        const w = Math.round(displayEl.clientWidth);
        if (w > 0) {
          lastWidths.set(displayEl, w);
          fitDisplayElement(displayEl, forceRemeasure);
        }
      }
    };

    fitAll(false);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        if (myGen !== fitGenRef.current) return;
        for (const entry of entries) {
          const displayEl = entry.target as HTMLElement;
          const nextWidth = Math.round(displayEl.clientWidth);
          if (nextWidth <= 0 || lastWidths.get(displayEl) === nextWidth) continue;
          lastWidths.set(displayEl, nextWidth);
          fitDisplayElement(displayEl, true);
        }
      });
      for (const displayEl of displayNodes) {
        observer.observe(displayEl);
      }
    }

    let fontScaleObserver: MutationObserver | null = null;
    const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
    if (rootEl && typeof MutationObserver !== 'undefined') {
      let lastFontScale = rootEl.dataset.fontScale;
      fontScaleObserver = new MutationObserver(() => {
        if (myGen !== fitGenRef.current) return;
        const nextFontScale = rootEl.dataset.fontScale;
        if (nextFontScale === lastFontScale) return;
        lastFontScale = nextFontScale;
        fitAll(true);
      });
      fontScaleObserver.observe(rootEl, {
        attributes: true,
        attributeFilter: ['data-font-scale'],
      });
    }

    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready && fonts.status !== 'loaded') {
      void fonts.ready.then(() => {
        fitAll(true);
      });
    }

    return () => {
      if (fitGenRef.current === myGen) {
        fitGenRef.current += 1;
      }
      observer?.disconnect();
      fontScaleObserver?.disconnect();
      lastWidths.clear();
    };
  }, [markup]);

  const Tag = as;
  const combinedClass = className ? `math-prose ${className}` : 'math-prose';
  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        containerRef.current = node;
      }}
      className={combinedClass}
      dangerouslySetInnerHTML={markup}
    />
  );
});

export const MathText = memo(function MathText({
  text,
  className,
  as = 'span',
  paragraphs = false,
}: MathTextProps) {
  const parts = useMemo(() => {
    if (!paragraphs || typeof text !== 'string' || !text.includes('\n\n')) {
      return null;
    }
    return text
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
  }, [paragraphs, text]);

  if (parts && parts.length > 1) {
    return (
      <div className={className ? `space-y-3 ${className}` : 'space-y-3'}>
        {parts.map((part, idx) => (
          <MathBlock key={`${idx}:${part}`} text={part} as="p" />
        ))}
      </div>
    );
  }

  return <MathBlock text={text} className={className} as={as} />;
});
