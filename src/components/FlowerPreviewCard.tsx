import { useEffect, useRef } from 'react';
import { getFlowerVoxelBlueprint } from '../game/voxelModels';
import { FLOWER_CONFIGS, type FlowerType } from '../game/wishRules';

interface FlowerPreviewCanvasProps {
  flowerType: FlowerType;
  selected: boolean;
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  const r = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Renders a crisp rotating 3D voxel preview of the exact flower blueprint
 * using painter's-algorithm isometric cube projection (zero extra WebGL contexts).
 */
export function FlowerPreviewCanvas({ flowerType, selected }: FlowerPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const blueprint = getFlowerVoxelBlueprint(flowerType);
    const cfg = FLOWER_CONFIGS[flowerType];
    let rafId = 0;
    let angle = flowerType.length * 0.7;

    const isSunbloom = flowerType === 'sunbloom';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 92;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const draw = () => {
      ctx.clearRect(0, 0, size, size);

      // Soft radial glow behind flower matching its signature hue
      const grad = ctx.createRadialGradient(size / 2, size * 0.44, 4, size / 2, size * 0.44, 38);
      grad.addColorStop(0, selected ? `${cfg.glowHex}55` : `${cfg.glowHex}30`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Ground disc shadow
      ctx.fillStyle = 'rgba(7, 9, 24, 0.5)';
      ctx.beginPath();
      ctx.ellipse(size / 2, size * 0.82, 18, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();

      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const tilt = 0.42;
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      const scale = 36;
      const cx = size / 2;
      const cy = size * 0.82;

      const project = (vx: number, vy: number, vz: number) => {
        const rx = vx * cosA - vz * sinA;
        const rz = vx * sinA + vz * cosA;
        const py = vy * cosT - rz * sinT;
        const pz = vy * sinT + rz * cosT;
        return { x: cx + rx * scale, y: cy - py * scale, z: pz };
      };

      // Build cube faces from blueprint and depth-sort
      interface Face {
        pts: { x: number; y: number }[];
        depth: number;
        fill: string;
        stroke: string;
      }
      const faces: Face[] = [];

      for (const v of blueprint) {
        const baseY = isSunbloom && v.head ? v.y + 1.06 : v.y;
        const hx = v.sx * 0.5;
        const hy = v.sy * 0.5;
        const hz = v.sz * 0.5;

        const corners = [
          [-hx, -hy, -hz],
          [hx, -hy, -hz],
          [hx, hy, -hz],
          [-hx, hy, -hz],
          [-hx, -hy, hz],
          [hx, -hy, hz],
          [hx, hy, hz],
          [-hx, hy, hz],
        ].map(([ox, oy, oz]) => project(v.x + ox, baseY + oy, v.z + oz));

        const quads: { idx: [number, number, number, number]; shade: number }[] = [
          { idx: [0, 1, 2, 3], shade: 0.78 }, // back
          { idx: [4, 5, 6, 7], shade: 1.02 }, // front
          { idx: [0, 4, 7, 3], shade: 0.86 }, // left
          { idx: [1, 5, 6, 2], shade: 0.94 }, // right
          { idx: [3, 2, 6, 7], shade: 1.18 }, // top
        ];

        const baseHex = v.color;
        for (const q of quads) {
          const pts = q.idx.map((ci) => corners[ci]);
          const depth = q.idx.reduce((sum, ci) => sum + corners[ci].z, 0) / 4;
          const emissiveBoost = v.emissiveIntensity ? Math.min(0.28, v.emissiveIntensity * 0.14) : 0;
          faces.push({
            pts,
            depth,
            fill: shadeHex(baseHex, q.shade + emissiveBoost),
            stroke: 'rgba(14, 16, 36, 0.28)',
          });
        }
      }

      faces.sort((a, b) => a.depth - b.depth);
      ctx.lineWidth = 0.7;
      for (const f of faces) {
        ctx.beginPath();
        ctx.moveTo(f.pts[0].x, f.pts[0].y);
        ctx.lineTo(f.pts[1].x, f.pts[1].y);
        ctx.lineTo(f.pts[2].x, f.pts[2].y);
        ctx.lineTo(f.pts[3].x, f.pts[3].y);
        ctx.closePath();
        ctx.fillStyle = f.fill;
        ctx.fill();
        ctx.strokeStyle = f.stroke;
        ctx.stroke();
      }

      angle += selected ? 0.026 : 0.011;
      rafId = requestAnimationFrame(draw);
    };

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      draw();
      cancelAnimationFrame(rafId);
    } else {
      draw();
    }

    return () => cancelAnimationFrame(rafId);
  }, [flowerType, selected]);

  return (
    <canvas
      ref={canvasRef}
      className="w-[92px] h-[92px] mx-auto block"
      aria-hidden="true"
    />
  );
}
