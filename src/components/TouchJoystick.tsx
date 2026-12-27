import { useRef, useState } from 'react';

interface TouchJoystickProps {
  onVectorChange: (vx: number, vz: number) => void;
}

const MAX_RADIUS = 34;

export function TouchJoystick({ onVectorChange }: TouchJoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_RADIUS) {
      dx = (dx / dist) * MAX_RADIUS;
      dy = (dy / dist) * MAX_RADIUS;
    }
    setKnobOffset({ x: dx, y: dy });
    onVectorChange(dx / MAX_RADIUS, dy / MAX_RADIUS);
  };

  const reset = () => {
    pointerIdRef.current = null;
    setKnobOffset({ x: 0, y: 0 });
    onVectorChange(0, 0);
  };

  return (
    <div
      ref={baseRef}
      role="application"
      aria-label="Movement joystick"
      className="relative w-24 h-24 rounded-full flex items-center justify-center touch-none select-none"
      style={{
        backgroundColor: 'rgba(16, 20, 48, 0.72)',
        border: '2px solid rgba(183, 148, 244, 0.5)',
        boxShadow: '0 8px 20px rgba(5, 7, 20, 0.48)',
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromClient(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        updateFromClient(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        reset();
      }}
      onPointerCancel={reset}
    >
      <div
        className="w-11 h-11 rounded-full pointer-events-none"
        style={{
          backgroundColor: '#e8b54f',
          border: '2px solid #ffe4a1',
          boxShadow: '0 2px 8px rgba(5, 7, 20, 0.55)',
          transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)`,
        }}
      />
    </div>
  );
}
