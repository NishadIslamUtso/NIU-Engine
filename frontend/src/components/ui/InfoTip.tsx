import React, { useState } from 'react';

interface InfoTipProps {
  text: string;
}

/**
 * Unobtrusive inline help icon. Tooltip bubble uses pointer-events-none and
 * opens cleanly above the icon so it never covers or blocks adjacent controls.
 */
export const InfoTip: React.FC<InfoTipProps> = ({ text }) => {
  const [open, setOpen] = useState(false);

  return (
    <span
      className="relative inline-flex shrink-0 items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <span
        tabIndex={0}
        role="img"
        aria-label={text}
        className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-outline-variant bg-surface-container-low font-mono text-[10px] leading-none text-on-surface-variant hover:border-primary hover:text-primary"
      >
        ?
      </span>
      {open && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-0 z-50 mb-1.5 w-60 rounded-xs border border-outline-variant bg-surface-container-highest px-2.5 py-1.5 font-body text-body-xs leading-snug text-on-surface shadow-lg"
        >
          {text}
        </span>
      )}
    </span>
  );
};
