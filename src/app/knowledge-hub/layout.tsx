import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ananta Knowledge Hub | Ananta Labs India",
  description:
    "Engineering insights, AI research notes, computer vision studies, and hardware development articles from Ananta Labs India.",
  alternates: {
    canonical: "https://anantalabsindia.org/knowledge-hub",
  },
  openGraph: {
    title: "Ananta Knowledge Hub | Ananta Labs India",
    description:
      "Engineering insights, AI research notes, computer vision studies, and hardware development articles from Ananta Labs India.",
    url: "https://anantalabsindia.org/knowledge-hub",
  },
};

export default function KnowledgeHubLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
