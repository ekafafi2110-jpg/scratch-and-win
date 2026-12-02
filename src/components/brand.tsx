import { getStoreName } from "@/lib/store-config";

export function Brand() {
  const name = getStoreName(process.env.NEXT_PUBLIC_STORE_NAME ?? "كرز وعنب");
  return (
    <div className="brand">
      <div className="brand-copy">
        <strong>{name}</strong>
        <span>نظام الكشط والربح</span>
      </div>
      {name === "كرز وعنب" && <span className="brand-fruit" aria-hidden="true"><span>🍇</span><span>🍒</span></span>}
    </div>
  );
}
