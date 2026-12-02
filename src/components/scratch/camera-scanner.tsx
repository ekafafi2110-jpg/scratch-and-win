"use client";

import { useEffect, useRef, useState } from "react";
import { scratchTokenPattern } from "@/lib/scratch-inputs";

export function CameraScanner({ onScan, onClose }: { onScan: (token: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("جارٍ فتح الكاميرا…");

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | undefined;
    const target = video.current!;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    function stop() {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      target.srcObject = null;
    }

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || !context) throw new Error("Camera unavailable");
        const { default: decode } = await import("jsqr");
        if (stopped) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        target.srcObject = stream;
        await target.play();
        if (stopped) return;
        setMessage("وجّه الكاميرا إلى رمز الاستبدال.");
        const frame = () => {
          if (stopped) return;
          if (target.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && target.videoWidth && target.videoHeight) {
            const scale = Math.min(1, 640 / Math.max(target.videoWidth, target.videoHeight));
            canvas.width = Math.max(1, Math.round(target.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(target.videoHeight * scale));
            context.drawImage(target, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            const code = decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: "dontInvert" })?.data;
            if (code && scratchTokenPattern.test(code)) {
              stop();
              onScan(code);
              return;
            }
            if (code) setMessage("استخدم رمز الاستبدال الظاهر على شاشة الجائزة.");
          }
          timer = window.setTimeout(frame, 180);
        };
        frame();
      } catch (error) {
        if (stopped) return;
        stop();
        const denied = error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name);
        setMessage(denied ? "لم يُسمح باستخدام الكاميرا. أدخل رقم الكوبون يدويًا."
          : "الكاميرا غير متاحة. أدخل رقم الكوبون يدويًا.");
      }
    }

    void start();
    return stop;
  }, [onScan]);

  return (
    <section className="promotion-camera">
      <video ref={video} muted playsInline aria-label="معاينة رمز الاستبدال" />
      <p role="status">{message}</p>
      <button type="button" className="button button-outline" onClick={onClose}>إغلاق الكاميرا</button>
    </section>
  );
}
