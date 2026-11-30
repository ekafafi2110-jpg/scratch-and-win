import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "اكشط واربح",
  description: "قاعدة مستقلة لحملات اكشط واربح للمتاجر.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
