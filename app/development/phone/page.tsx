import type { Metadata, Viewport } from "next";
import PhoneTrial from "./PhoneTrial";
import "../../../src/main.css";
import "../../../src/marker.css";
import "../../../src/hand.css";
import "./phone.css";

export const metadata: Metadata = {
  title: "휴대전화 성능 측정 · 12ㆍ29여객기참사 추모 공간",
  description:
    "별밤과 눈 내리는 밤, 강풍과 폭우 속에서 리본 576장이 걸린 해안을 왕복하며 이 기기의 화면 움직임을 확인합니다.",
  alternates: { canonical: "/development/phone/" },
};
export const viewport: Viewport = {
  themeColor: "#faf8f2",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function PhonePage() {
  return <PhoneTrial />;
}
