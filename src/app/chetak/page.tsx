import type { Metadata } from "next";
import ChetakChatInterface from "@/components/chetak/ChetakChatInterface";

export const metadata: Metadata = {
  title: "Chetak 1.1 | Ananta Labs India",
  description:
    "Interactive conversational AI, SymPy-verified scientific reasoning, and multi-format document generation powered by Chetak 1.1 from Ananta Labs India.",
};

export default function ChetakPage() {
  return <ChetakChatInterface />;
}
