import { memo, useMemo } from 'react';
import { renderMathTextToHtml } from '../core/math';

export interface MathTextProps {
  text: string;
  className?: string;
  as?: 'span' | 'div' | 'p';
  paragraphs?: boolean;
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
  // Memoized `{ __html }` object reference keeps DOM innerHTML writes idempotent when `text` is unchanged
  const markup = useMemo(() => ({ __html: renderMathTextToHtml(text) }), [text]);
  const Tag = as;
  const combinedClass = className ? `math-prose ${className}` : 'math-prose';
  return <Tag className={combinedClass} dangerouslySetInnerHTML={markup} />;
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
