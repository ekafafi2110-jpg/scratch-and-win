import { couponNumber, prizeValue, type PrizeDetails, type Tier } from "@/lib/scratch-presentation";
import { displayTime } from "@/lib/manager/presentation";

export async function saveCoupon(code: string, qr: string, prize: PrizeDetails, expires: string, tier: Tier, cardNumber?: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 760;
  canvas.height = 850;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");

  // Compose only the visible redemption details. Never rasterize the page or its URL.
  const image = new Image();
  image.src = qr;
  await image.decode();
  context.fillStyle = tier === "premium" ? "#ffedbb" : "#f1ebef";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.textAlign = "center";
  context.fillStyle = "#4d183e";
  context.direction = "rtl";
  context.font = "bold 47px Arial, sans-serif";
  context.fillText("مبروك! لقد ربحت جائزتك", 380, 88, 660);
  context.font = "bold 38px Arial, sans-serif";
  context.fillText(prize.name, 380, 152, 660);
  context.font = "27px Arial, sans-serif";
  const value = prizeValue(prize);
  if (value) context.fillText(value, 380, 194, 660);
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 180, 225, 400, 400);
  context.font = "bold 26px Arial, sans-serif";
  context.fillText(cardNumber ? "رقم البطاقة" : "رمز الاستبدال", 380, 672);
  const lines = !cardNumber && couponNumber(code).match(/^(.*?)-(\w{8}-\w{8}-\w{8}-\w{8})$/);
  context.direction = "ltr";
  context.font = cardNumber ? "bold 36px monospace" : "24px monospace";
  context.fillText(cardNumber ?? (lines ? lines[1] : couponNumber(code)), 380, 710, 660);
  if (lines) context.fillText(lines[2], 380, 745, 660);
  context.direction = "rtl";
  context.font = "26px Arial, sans-serif";
  context.fillText(`صالحة حتى ${displayTime(expires)} (عمّان)`, 380, 805, 660);

  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = "جائزة-اكشط-واربح.png";
  document.body.append(link);
  link.click();
  link.remove();
}
