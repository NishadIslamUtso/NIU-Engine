import React, { useCallback, useRef } from 'react';

type PanelResizeRailProps = {
  /** Controlled size in pixels (all 3 prop names supported for legacy workspaces). */
  width?: number;
  size?: number;
  value?: number;
  /** Min size in pixels. */
  minWidth?: number;
  minSize?: number;
  min?: number;
  /** Max size in pixels. */
  maxWidth?: number;
  maxSize?: number;
  max?: number;
  /** Called with new clamped pixel size on drag. */
  onWidthChange?: (next: number) => void;
  onResize?: (next: number) => void;
  onChange?: (next: number) => void;
  /** Called once when drag finishes. */
  onDragEnd?: (next: number) => void;
  /** 'vertical' splits left/right columns; 'horizontal' splits top/bottom rows. */
  orientation?: 'vertical' | 'horizontal';
  /** Legacy shorthand for orientation="vertical". */
  vertical?: boolean;
  /** Invert drag delta (use for right-side or bottom-side docked panels). */
  invert?: boolean;
  /** Visual style variant. */
  variant?: 'default' | 'chevron';
  className?: string;
};

export const PanelResizeRail: React.FC<PanelResizeRailProps> = (props) => {
  const {
    orientation: orientationProp,
    vertical,
    invert = false,
    variant = 'default',
    className = '',
    onDragEnd,
  } = props;

  const orientation: 'vertical' | 'horizontal' =
    orientationProp ?? (vertical ? 'vertical' : vertical === false ? 'horizontal' : 'vertical');
  const currentSize = props.width ?? props.size ?? props.value ?? 260;
  const minBound = props.minWidth ?? props.minSize ?? props.min ?? 160;
  const maxBound = props.maxWidth ?? props.maxSize ?? props.max ?? 680;
  const emitResize = props.onWidthChange ?? props.onResize ?? props.onChange;

  const latestSizeRef = useRef(currentSize);
  latestSizeRef.current = currentSize;

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const startCoord = orientation === 'vertical' ? e.clientX : e.clientY;
      const startSize = latestSizeRef.current;

      document.body.style.cursor = orientation === 'vertical' ? 'col-resize' : 'row-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: PointerEvent) => {
        const coord = orientation === 'vertical' ? ev.clientX : ev.clientY;
        const rawDelta = coord - startCoord;
        const delta = invert ? -rawDelta : rawDelta;
        const next = Math.round(Math.max(minBound, Math.min(maxBound, startSize + delta)));
        latestSizeRef.current = next;
        emitResize?.(next);
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        onDragEnd?.(latestSizeRef.current);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [orientation, invert, minBound, maxBound, emitResize, onDragEnd]
  );

  const isVert = orientation === 'vertical';

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-valuemin={minBound}
      aria-valuemax={maxBound}
      aria-valuenow={currentSize}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      title={isVert ? 'Drag to resize panel' : 'Drag to resize height'}
      className={`group relative z-10 shrink-0 select-none bg-outline-variant/60 transition-colors hover:bg-primary/60 active:bg-primary ${
        isVert ? 'h-full w-[5px] cursor-col-resize' : 'h-[5px] w-full cursor-row-resize'
      } ${className}`}
    >
      {variant === 'chevron' && (
        <div
          className={`pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-highest text-on-surface-variant group-hover:border-primary group-hover:text-primary ${
            isVert ? 'h-7 w-[9px]' : 'h-[9px] w-7'
          }`}
        >
          <span className="text-[7px] leading-none">{isVert ? '⋮' : '⋯'}</span>
        </div>
      )}
    </div>
  );
};

export default PanelResizeRail;
