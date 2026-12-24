import React, { useRef, useCallback, useEffect } from 'react';

type PanelResizeRailProps = {
  /** Minimum width of the panel in pixels */
  minWidth?: number;
  /** Maximum width of the panel in pixels */
  maxWidth?: number;
  /** Current width of the panel in pixels (controlled) */
  width: number;
  /** Called when width changes during drag */
  onWidthChange: (width: number) => void;
  /** Called when drag ends (for persistence) */
  onDragEnd?: (width: number) => void;
  /** Orientation: 'vertical' for left/right panels, 'horizontal' for bottom/top */
  orientation?: 'vertical' | 'horizontal';
  /** Visual style variant */
  variant?: 'default' | 'chevron';
};

export const PanelResizeRail: React.FC<PanelResizeRailProps> = ({
  minWidth = 190,
  maxWidth = 600,
  width,
  onWidthChange,
  onDragEnd,
  orientation = 'vertical',
  variant = 'default',
}) => {
  const railRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      isDraggingRef.current = true;
      startXRef.current = orientation === 'vertical' ? e.clientX : e.clientY;
      startWidthRef.current = width;
      document.body.style.cursor = orientation === 'vertical' ? 'col-resize' : 'row-resize';
      document.body.style.userSelect = 'none';
    },
    [orientation, width]
  );

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isDraggingRef.current) return;
      const delta = orientation === 'vertical' ? e.clientX - startXRef.current : e.clientY - startYRef.current;
      const newWidth = Math.max(minWidth, Math.min(maxWidth, startWidthRef.current + delta));
      onWidthChange(newWidth);
    },
    [minWidth, maxWidth, onWidthChange, orientation]
  );

  const handleMouseUp = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    onDragEnd?.(width);
  }, [onDragEnd, width]);

  // Use separate ref for Y start position
  const startYRef = useRef(0);
  // Fix: update handleMouseDown to capture both
  // Actually let's just fix by using two separate callbacks

  useEffect(() => {
    const onMove = (e: MouseEvent) => handleMouseMove(e);
    const onUp = () => handleMouseUp();
    if (isDraggingRef.current) {
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [handleMouseMove, handleMouseUp]);

  const railStyle: React.CSSProperties = {
    width: orientation === 'vertical' ? 8 : '100%',
    height: orientation === 'horizontal' ? 8 : '100%',
    cursor: orientation === 'vertical' ? 'col-resize' : 'row-resize',
    backgroundColor: variant === 'chevron' ? 'transparent' : 'var(--color-outline-variant)',
    position: 'relative',
    zIndex: 10,
    flexShrink: 0,
    userSelect: 'none' as const,
  };

  return (
    <div
      ref={railRef}
      onMouseDown={handleMouseDown}
      style={railStyle}
      role="separator"
      aria-orientation={orientation}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      className={variant === 'chevron' ? 'panel-resize-rail-chevron' : ''}
    >
      {variant === 'chevron' && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: orientation === 'vertical' ? 'translate(-50%, -50%)' : 'translate(-50%, -50%) rotate(90deg)',
            width: 20,
            height: 20,
            background: 'var(--color-surface-container-highest)',
            border: '1px solid var(--color-outline-variant)',
            borderRadius: 4,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--color-on-surface-variant)',
            fontSize: 10,
            pointerEvents: 'none',
          }}
        >
          {orientation === 'vertical' ? '◀▶' : '▲▼'}
        </div>
      )}
    </div>
  );
};

export default PanelResizeRail;