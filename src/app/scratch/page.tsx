import { connection } from "next/server";
import { Brand } from "@/components/brand";
import { CustomerCard } from "@/components/scratch/customer-card";
import { GiftArt } from "@/components/scratch/visuals";
import "./promotion.css";

export const metadata = {
  title: "بطاقة اكشط واربح",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function ScratchPage() {
  await connection();
  return (
    <main className="promotion-shell">
      <div className="promotion-content promotion-customer">
        <header className="promotion-brand"><Brand /></header>
        <GiftArt />
        <CustomerCard />
      </div>
    </main>
  );
}
