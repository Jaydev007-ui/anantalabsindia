import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy | Ananta Labs India",
  description:
    "Privacy policy and data safeguarding guidelines of Ananta Labs India.",
  alternates: {
    canonical: "https://anantalabsindia.org/privacy",
  },
  openGraph: {
    title: "Privacy Policy | Ananta Labs India",
    description:
      "Privacy policy and data safeguarding guidelines of Ananta Labs India.",
    url: "https://anantalabsindia.org/privacy",
  },
};

export default function PrivacyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
