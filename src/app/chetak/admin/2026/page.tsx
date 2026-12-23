import type { Metadata, Viewport } from "next";
import ChetakAdminDashboard from "@/components/chetak/ChetakAdminDashboard";

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#0B1120",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export const metadata: Metadata = {
  title: "Chetak AI Admin Console",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      "max-snippet": 0,
    },
  },
};

export default function ChetakAdmin2026Page() {
  return <ChetakAdminDashboard />;
}
