import type { Metadata } from "next";
import QueueProofRoute from "../QueueProofRoute";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Ask with proof",
  description: "Ask a question over the connected sources and read the cited answer.",
};

export default function DemoPage() {
  return <QueueProofRoute initialTab="ask" />;
}
