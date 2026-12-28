import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Products | Ananta Labs India",
  description:
    "Laboratory-grade fluidics preservation and precision engineering systems built by Ananta Labs India in Vadodara, Gujarat.",
  alternates: {
    canonical: "https://anantalabsindia.org/products",
  },
  openGraph: {
    title: "Products | Ananta Labs India",
    description:
      "Laboratory-grade fluidics preservation and precision engineering systems built by Ananta Labs India in Vadodara, Gujarat.",
    url: "https://anantalabsindia.org/products",
  },
};

export default function ProductsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
