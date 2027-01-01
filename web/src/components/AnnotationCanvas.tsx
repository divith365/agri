import { useRef, useState } from 'react';
import type { AnnotationStroke } from '@agri/shared';

interface AnnotationCanvasProps {
  strokes: AnnotationStroke[];
  tool: 'none' | 'pen' | 'tick' | 'cross' | 'circle';
  color?: string;
  disabled?: boolean;
  onChange: (next: AnnotationStroke[]) => void;
}

export function AnnotationCanvas({
  strokes,
  tool,
  color = '#dc2626',
  disabled = false,
  onChange
}: AnnotationCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drawing, setDrawing] = useState<AnnotationStroke | null>(null);

  function getPoint(e: React.PointerEvent<SVGSVGElement>): { x: number; y: number } {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10,
      y: Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10
    };
  }

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (disabled || tool === 'none') return;
    const pt = getPoint(e);
    if (tool === 'pen') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrawing({
        id: crypto.randomUUID(),
        type: 'pen',
        color,
        width: 0.45,
        points: [pt]
      });
    } else {
      onChange([
        ...strokes,
        {
          id: crypto.randomUUID(),
          type: tool,
          color,
          x: pt.x,
          y: pt.y
        }
      ]);
    }
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!drawing || drawing.type !== 'pen') return;
    const pt = getPoint(e);
    setDrawing({
      ...drawing,
      points: [...(drawing.points ?? []), pt]
    });
  }

  function handlePointerUp() {
    if (!drawing) return;
    if ((drawing.points?.length ?? 0) >= 2) {
      onChange([...strokes, drawing]);
    }
    setDrawing(null);
  }

  const allStrokes = drawing ? [...strokes, drawing] : strokes;

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={`absolute inset-0 h-full w-full ${
        !disabled && tool !== 'none' ? 'cursor-crosshair touch-none' : 'pointer-events-none'
      }`}
    >
      {allStrokes.map((s) => {
        if (s.type === 'pen' && s.points && s.points.length > 0) {
          const d = s.points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
          return (
            <path
              key={s.id}
              d={d}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width ?? 0.45}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        if (s.type === 'tick' && s.x !== undefined && s.y !== undefined) {
          return (
            <path
              key={s.id}
              d={`M ${s.x - 1.5} ${s.y} L ${s.x - 0.3} ${s.y + 1.4} L ${s.x + 2} ${s.y - 1.6}`}
              fill="none"
              stroke={s.color}
              strokeWidth={0.55}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        if (s.type === 'cross' && s.x !== undefined && s.y !== undefined) {
          return (
            <path
              key={s.id}
              d={`M ${s.x - 1.4} ${s.y - 1.4} L ${s.x + 1.4} ${s.y + 1.4} M ${s.x + 1.4} ${s.y - 1.4} L ${s.x - 1.4} ${s.y + 1.4}`}
              fill="none"
              stroke={s.color}
              strokeWidth={0.55}
              strokeLinecap="round"
            />
          );
        }
        if (s.type === 'circle' && s.x !== undefined && s.y !== undefined) {
          return (
            <circle
              key={s.id}
              cx={s.x}
              cy={s.y}
              r={2.2}
              fill="none"
              stroke={s.color}
              strokeWidth={0.5}
            />
          );
        }
        return null;
      })}
    </svg>
  );
}
