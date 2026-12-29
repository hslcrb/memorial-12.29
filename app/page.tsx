import type { Metadata } from "next";
import ShoreView from "./ShoreView";
import ShoreRuntime from "./ShoreRuntime";
import "../src/main.css";
import "../src/marker.css";
import "../src/hand.css";

export const metadata: Metadata = { alternates: { canonical: "/" } };
export default function Coast() {
  return (
    <>
      <ShoreView />
      <ShoreRuntime />
    </>
  );
}
