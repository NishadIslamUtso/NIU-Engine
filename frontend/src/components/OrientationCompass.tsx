import React, { useMemo } from 'react';
import * as THREE from 'three';

interface OrientationCompassProps {
  quaternion: [number, number, number, number];
  onSnapAxis: (axis: 'x' | '-x' | 'y' | '-y' | 'z' | '-z') => void;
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
}) => {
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
  const radius = 20;

  return (
    <div
      title="Click X/Y/Z to snap view · RMB in viewport to orbit"
      className="pointer-events-auto flex h-16 w-16 select-none items-center justify-center rounded-xs border border-outline-variant bg-surface-dim/80 hover:border-primary hover:bg-surface-dim"
    >
      <svg className="h-14 w-14 overflow-visible" viewBox="0 0 64 64">
        <circle
          cx={cx}
          cy={cy}
          r={24}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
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
              strokeWidth={2}
            />
          ))}
        {projected.map((d) => {
          const px = cx + d.vx * radius;
          const py = cy + d.vy * radius;
          const r = d.positive ? 5.5 : 3.6;
          return (
            <g
              key={d.axisKey}
              onClick={() => onSnapAxis(d.axisKey)}
              className="cursor-pointer"
            >
              <circle
                cx={px}
                cy={py}
                r={r}
                fill={d.positive ? d.color : '#2A2F3A'}
                stroke={d.color}
                strokeWidth={d.positive ? 0 : 1.2}
                opacity={d.vz < -0.2 ? 0.6 : 0.95}
              />
              <text
                x={px}
                y={py + (d.positive ? 2.5 : 2.1)}
                textAnchor="middle"
                fill={d.positive ? '#FFFFFF' : d.color}
                fontSize={d.positive ? 7 : 5.6}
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
  );
};
