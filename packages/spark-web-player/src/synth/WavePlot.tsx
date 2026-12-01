import { useEffect, useRef } from "preact/hooks";

export function WavePlot({
  values,
  min,
  max,
  label,
}: {
  values: ArrayLike<number>;
  min: number;
  max: number;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const draw = () => {
      const scale = window.devicePixelRatio;
      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      canvas.width = width;
      canvas.height = height;
      const y = (value: number) => (1 - (value - min) / (max - min)) * (height - 2) + 1;
      context.strokeStyle = getComputedStyle(canvas).color;
      context.lineWidth = Math.max(1, scale);
      if (min < 0 && max > 0) {
        context.globalAlpha = 0.25;
        context.beginPath();
        context.moveTo(0, y(0));
        context.lineTo(width, y(0));
        context.stroke();
        context.globalAlpha = 1;
      }
      if (values.length === 0) return;
      context.beginPath();
      if (values.length <= width) {
        for (let i = 0; i < values.length; i++) {
          context.lineTo(i * width / Math.max(1, values.length - 1), y(values[i] ?? 0));
        }
      } else {
        for (let x = 0; x < width; x++) {
          const start = Math.floor(x * values.length / width);
          const end = Math.floor((x + 1) * values.length / width);
          let low = values[start] ?? 0;
          let high = low;
          for (let i = start + 1; i < end; i++) {
            const value = values[i] ?? 0;
            low = Math.min(low, value);
            high = Math.max(high, value);
          }
          context.moveTo(x + 0.5, y(low));
          context.lineTo(x + 0.5, y(high) - 1);
        }
      }
      context.stroke();
    };
    const size = new ResizeObserver(draw);
    size.observe(canvas);
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true });
    theme.observe(document.body, { attributes: true });
    const forcedColors = matchMedia("(forced-colors: active)");
    forcedColors.addEventListener("change", draw);
    draw();
    return () => {
      size.disconnect();
      theme.disconnect();
      forcedColors.removeEventListener("change", draw);
    };
  }, [values, min, max]);
  return <canvas ref={ref} role="img" aria-label={label} />;
}
