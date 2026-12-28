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
  /** Optional default size used by double-click reset. */
  defaultSize?: number;
  /** Called with new clamped pixel size on drag or keyboard nudge. */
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
    variant = 'chevron',
    className = '',
    onDragEnd,
  } = props;

  const orientation: 'vertical' | 'horizontal' =
    orientationProp ?? (vertical ? 'vertical' : vertical === false ? 'horizontal' : 'vertical');
  const currentSize = props.width ?? props.size ?? props.value ?? 260;
  const minBound = props.minWidth ?? props.minSize ?? props.min ?? 120;
  const maxBound = props.maxWidth ?? props.maxSize ?? props.max ?? 900;
  const emitResize = props.onWidthChange ?? props.onResize ?? props.onChange;

  const initialSizeRef = useRef<number>(props.defaultSize ?? currentSize);
  const latestSizeRef = useRef<number>(currentSize);
  latestSizeRef.current = currentSize;

  const clamp = useCallback(
    (v: number) => Math.round(Math.max(minBound, Math.min(maxBound, v))),
    [minBound, maxBound]
  );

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
        const next = clamp(startSize + delta);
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
    [orientation, invert, clamp, emitResize, onDragEnd]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 40 : 12;
      const isVert = orientation === 'vertical';
      let delta = 0;
      if (isVert && e.key === 'ArrowLeft') delta = invert ? step : -step;
      else if (isVert && e.key === 'ArrowRight') delta = invert ? -step : step;
      else if (!isVert && e.key === 'ArrowUp') delta = invert ? step : -step;
      else if (!isVert && e.key === 'ArrowDown') delta = invert ? -step : step;
      else return;
      e.preventDefault();
      const next = clamp(latestSizeRef.current + delta);
      latestSizeRef.current = next;
      emitResize?.(next);
    },
    [orientation, invert, clamp, emitResize]
  );

  const handleDoubleClick = useCallback(() => {
    const next = clamp(initialSizeRef.current);
    latestSizeRef.current = next;
    emitResize?.(next);
  }, [clamp, emitResize]);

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
      onKeyDown={handleKeyDown}
      onDoubleClick={handleDoubleClick}
      title={isVert ? 'Drag to resize (double-click to reset)' : 'Drag to resize height (double-click to reset)'}
      className={`group relative z-20 flex shrink-0 select-none items-center justify-center bg-surface-container-low transition-colors hover:bg-primary/20 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary active:bg-primary/35 ${
        isVert ? 'h-full w-2 cursor-col-resize' : 'h-2 w-full cursor-row-resize'
      } ${className}`}
    >
      {/* Centered hairline rule */}
      <div
        className={`pointer-events-none transition-colors group-hover:bg-primary group-active:bg-primary ${
          isVert ? 'h-full w-px bg-outline-variant' : 'h-px w-full bg-outline-variant'
        }`}
      />
      {/* Visible grab pill with subtle <||> / grip bars */}
      {variant !== 'default' ? (
        <div
          className={`pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-px rounded-xs border border-outline-variant/80 bg-surface-container-high px-0.5 text-on-surface-variant opacity-75 transition-all group-hover:scale-105 group-hover:border-primary group-hover:bg-surface-container-highest group-hover:text-primary group-hover:opacity-100 ${
            isVert ? 'h-7 w-[10px] flex-row' : 'h-[10px] w-7 flex-col'
          }`}
        >
          <span className={`block bg-current ${isVert ? 'h-3 w-px' : 'h-px w-3'}`} />
          <span className={`block bg-current ${isVert ? 'h-3 w-px' : 'h-px w-3'}`} />
        </div>
      ) : (
        <div
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xs bg-primary/70 opacity-0 transition-opacity group-hover:opacity-100 ${
            isVert ? 'h-6 w-[2px]' : 'h-[2px] w-6'
          }`}
        />
      )}
    </div>
  );
};

export default PanelResizeRail;
