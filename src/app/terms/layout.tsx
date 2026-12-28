import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service | Ananta Labs India",
  description:
    "Terms governing the usage of Ananta Labs India website and research platforms.",
  alternates: {
    canonical: "https://anantalabsindia.org/terms",
  },
  openGraph: {
    title: "Terms of Service | Ananta Labs India",
    description:
      "Terms governing the usage of Ananta Labs India website and research platforms.",
    url: "https://anantalabsindia.org/terms",
  },
};

export default function TermsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
