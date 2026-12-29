import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  metadataBase: new URL("https://memorial1229.kr/"),
  title: "12ㆍ29여객기참사 추모 공간",
  description:
    "2024년 12월 29일, 제주항공 2216편의 희생자를 기억합니다. 바닷가 철조망에 서로의 마음을 남깁니다.",
  icons: { icon: "/ribbon-base.svg" },
};
export const viewport: Viewport = {
  themeColor: "#a3becf",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body id="top">{children}</body>
    </html>
  );
}
