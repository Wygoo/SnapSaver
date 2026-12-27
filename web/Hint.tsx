import { useId } from 'react';

interface Props { label: string; text: string; /** The bubble opens above and to the right, or below and to the left. */ side: 'above' | 'below' }

/** A circled question mark whose explanation shows on hover, focus or tap. */
export function Hint({ label, text, side }: Props) {
  const id = useId();
  return (
    <span className={`hint ${side}`}>
      <button type="button" aria-label={label} aria-describedby={id}>?</button>
      <span role="tooltip" id={id}>{text}</span>
    </span>
  );
}
