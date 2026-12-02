import Image from "next/image";
import logo from "../../public/karaz-enab-logo.png";
import { getStoreName } from "@/lib/store-config";

export function Brand() {
  const name = getStoreName(process.env.NEXT_PUBLIC_STORE_NAME ?? "كرز وعنب");
  return (
    <div className="brand">
      <div className="brand-copy">
        <strong>{name}</strong>
        <span>نظام الكشط والربح</span>
      </div>
      {name === "كرز وعنب" && <Image className="brand-logo" src={logo} alt="" sizes="(max-width: 640px) 64px, 72px" />}
    </div>
  );
}
