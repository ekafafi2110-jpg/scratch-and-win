"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Tier } from "@/lib/scratch-presentation";

const width = 320;
const height = 170;
type Point = { x: number; y: number };

export function ScratchCanvas({ tier, threshold, busy, onReveal }: {
  tier: Tier; threshold: number; busy: boolean; onReveal: (progress: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const context = useRef<CanvasRenderingContext2D | null>(null);
  const stroke = useRef<{ id: number; point: Point } | null>(null);
  const cleared = useRef(0);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const surface = canvas.current?.getContext("2d", { willReadFrequently: true });
    if (!surface) return;
    context.current = surface;
    const gold = tier === "premium";
    surface.globalCompositeOperation = "source-over";
    const metal = surface.createLinearGradient(0, height, width, 0);
    const colors = gold ? ["#ba7c22", "#f9d879", "#fff4c3", "#c98b2a"] : ["#9493a0", "#e1dfe6", "#fffafd", "#a29da9"];
    colors.forEach((color, index) => metal.addColorStop(index / (colors.length - 1), color));
    surface.fillStyle = metal;
    surface.fillRect(0, 0, width, height);
    for (let y = 0; y < height; y += 3) {
      surface.fillStyle = y % 2 ? "#ffffff23" : "#3b193810";
      surface.fillRect(0, y, width, 1);
    }
    surface.textAlign = "center";
    surface.textBaseline = "middle";
    surface.fillStyle = gold ? "#592e0c" : "#332936";
    surface.font = "bold 34px Arial, sans-serif";
    surface.fillText("اكشط واربح", width / 2, height / 2);
    surface.globalCompositeOperation = "destination-out";
    surface.lineWidth = 37;
    surface.lineCap = "round";
    surface.lineJoin = "round";
    cleared.current = 0;
  }, [tier]);

  function draw(event: PointerEvent<HTMLCanvasElement>, start = false) {
    const surface = context.current;
    if (!surface || busy || cleared.current >= threshold) return;
    if (start && (stroke.current || event.button !== 0)) return;
    if (!start && stroke.current?.id !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = { x: (event.clientX - bounds.left) * width / bounds.width, y: (event.clientY - bounds.top) * height / bounds.height };
    const previous = stroke.current?.point ?? point;
    if (start) event.currentTarget.setPointerCapture(event.pointerId);
    stroke.current = { id: event.pointerId, point };
    surface.beginPath();
    surface.moveTo(previous.x, previous.y);
    surface.lineTo(point.x + 0.01, point.y);
    surface.stroke();

    const data = surface.getImageData(0, 0, width, height).data;
    let erased = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        if (data[(y * width + x) * 4 + 3] < 128) erased++;
      }
    }
    const next = Math.floor(erased * 40000 / (width * height));
    cleared.current = next;
    setProgress(Math.floor(next / 100));
    if (next >= threshold) onReveal(next);
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.id === event.pointerId) stroke.current = null;
  }

  return (
    <>
      <div className="promotion-scratch-area" aria-hidden="true">
        <span>✦</span>
        <canvas ref={canvas} width={width} height={height} onPointerDown={event => draw(event, true)}
          onPointerMove={event => draw(event)} onPointerUp={end} onLostPointerCapture={end} onPointerCancel={end} />
      </div>
      <div className="promotion-progress" aria-hidden="true">
        <progress max={100} value={progress} /><span dir="ltr">{progress}%</span>
      </div>
      <button type="button" className="button button-outline promotion-fallback" disabled={busy} onClick={() => onReveal(threshold)}>
        {busy ? "جارٍ كشف الجائزة…" : "اكشف الجائزة بدون خدش"}
      </button>
    </>
  );
}
