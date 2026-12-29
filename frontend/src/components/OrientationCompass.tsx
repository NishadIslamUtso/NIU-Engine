import React, { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

interface OrientationCompassProps {
  quaternion: [number, number, number, number];
  onSnapAxis: (axis: 'x' | '-x' | 'y' | '-y' | 'z' | '-z') => void;
  onOrbitDelta?: (dx: number, dy: number) => void;
  isOrtho?: boolean;
  onToggleProjection?: () => void;
}

interface AxisDot {
  label: string;
  axisKey: 'x' | '-x' | 'y' | '-y' | 'z' | '-z';
  color: string;
  vx: number;
  vy: number;
  vz: number;
  positive: boolean;
}

const AXES: Array<{
  label: string;
  axisKey: 'x' | '-x' | 'y' | '-y' | 'z' | '-z';
  color: string;
  vec: [number, number, number];
  positive: boolean;
}> = [
  { label: 'X', axisKey: 'x', color: '#E05A5A', vec: [1, 0, 0], positive: true },
  { label: '-X', axisKey: '-x', color: '#E05A5A', vec: [-1, 0, 0], positive: false },
  { label: 'Y', axisKey: 'y', color: '#63B85A', vec: [0, 1, 0], positive: true },
  { label: '-Y', axisKey: '-y', color: '#63B85A', vec: [0, -1, 0], positive: false },
  { label: 'Z', axisKey: 'z', color: '#4E8FE8', vec: [0, 0, 1], positive: true },
  { label: '-Z', axisKey: '-z', color: '#4E8FE8', vec: [0, 0, -1], positive: false },
];

export const OrientationCompass: React.FC<OrientationCompassProps> = ({
  quaternion,
  onSnapAxis,
  onOrbitDelta,
  isOrtho,
  onToggleProjection,
}) => {
  const dragRef = useRef<{ active: boolean; moved: boolean; lx: number; ly: number }>({
    active: false,
    moved: false,
    lx: 0,
    ly: 0,
  });
  const [hoveredAxis, setHoveredAxis] = useState<string | null>(null);

  const projected = useMemo(() => {
    const invQ = new THREE.Quaternion(
      quaternion[0],
      quaternion[1],
      quaternion[2],
      quaternion[3]
    ).invert();

    const dots: AxisDot[] = AXES.map((a) => {
      const v = new THREE.Vector3(a.vec[0], a.vec[1], a.vec[2]).applyQuaternion(invQ);
      return {
        label: a.label,
        axisKey: a.axisKey,
        color: a.color,
        vx: v.x,
        vy: -v.y,
        vz: v.z,
        positive: a.positive,
      };
    });

    dots.sort((a, b) => a.vz - b.vz);
    return dots;
  }, [quaternion]);

  const cx = 32;
  const cy = 32;
  const radius = 19;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    dragRef.current = { active: true, moved: false, lx: e.clientX, ly: e.clientY };
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current.active) return;
      const dx = ev.clientX - dragRef.current.lx;
      const dy = ev.clientY - dragRef.current.ly;
      if (Math.abs(dx) + Math.abs(dy) > 2) dragRef.current.moved = true;
      dragRef.current.lx = ev.clientX;
      dragRef.current.ly = ev.clientY;
      onOrbitDelta?.(dx, dy);
    };
    const onUp = () => {
      dragRef.current.active = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="pointer-events-auto flex select-none flex-col items-center">
      <div
        onPointerDown={onPointerDown}
        title="Drag to orbit · Click X/Y/Z to align view"
        className="flex h-[54px] w-[54px] cursor-grab items-center justify-center rounded-full border border-outline-variant/60 bg-surface-dim/70 backdrop-blur-xs hover:border-primary/70 active:cursor-grabbing"
      >
        <svg className="h-[52px] w-[52px] overflow-visible" viewBox="0 0 64 64">
          <circle
            cx={cx}
            cy={cy}
            r={26}
            fill="rgba(12,17,24,0.32)"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={1}
          />
          {projected
            .filter((d) => d.positive)
            .map((d) => (
              <line
                key={`line_${d.axisKey}`}
                x1={cx}
                y1={cy}
                x2={cx + d.vx * radius}
                y2={cy + d.vy * radius}
                stroke={d.color}
                strokeWidth={1.8}
                strokeLinecap="round"
                opacity={d.vz < -0.15 ? 0.5 : 0.95}
              />
            ))}
          {projected.map((d) => {
            const px = cx + d.vx * radius;
            const py = cy + d.vy * radius;
            const isHover = hoveredAxis === d.axisKey;
            const r = d.positive ? (isHover ? 6.8 : 6.0) : (isHover ? 5.0 : 4.2);
            return (
              <g
                key={d.axisKey}
                onMouseEnter={() => setHoveredAxis(d.axisKey)}
                onMouseLeave={() => setHoveredAxis(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!dragRef.current.moved) onSnapAxis(d.axisKey);
                }}
                className="cursor-pointer"
              >
                <circle
                  cx={px}
                  cy={py}
                  r={r}
                  fill={d.positive ? d.color : isHover ? d.color : '#1E2530'}
                  stroke={d.color}
                  strokeWidth={d.positive ? (isHover ? 1.4 : 0.4) : 1.2}
                  opacity={d.vz < -0.25 && !isHover ? 0.58 : 0.98}
                />
                <text
                  x={px}
                  y={py + (d.positive ? 2.3 : 1.9)}
                  textAnchor="middle"
                  fill={d.positive || isHover ? '#FFFFFF' : d.color}
                  fontSize={d.positive ? 6.8 : 5.4}
                  fontWeight="700"
                  fontFamily="Spline Sans Mono, monospace"
                >
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {onToggleProjection && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggleProjection(); }}
          title="Toggle Perspective / Orthographic"
          className="mt-0.5 rounded-xs border border-outline-variant/70 bg-surface-dim/80 px-1.5 py-0.5 font-mono text-[9px] leading-none text-on-surface-variant hover:border-primary hover:text-primary"
        >
          {isOrtho ? 'ORTHO' : 'PERSP'}
        </button>
      )}
    </div>
  );
};
