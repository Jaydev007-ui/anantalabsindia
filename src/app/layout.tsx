import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import UnifyEngine from "@/components/ui/UnifyEngine";
import AiChatbot from "@/components/chatbot/AiChatbot";

export const metadata: Metadata = {
  metadataBase: new URL("https://anantalabsindia.org"),
  title: "Ananta Labs India | Chetak AI & Founder-Led Deep-Tech R&D Lab",
  description:
    "Ananta Labs India is a founder-led deep-tech R&D lab based in Vadodara, Gujarat, India, developing intelligence for real-world systems across AI, computer vision, medical technology, and manufacturing.",
  keywords: [
    "Chetak AI",
    "Chetak AI Ananta Labs India",
    "Artificial Intelligence India",
    "Healthcare AI",
    "Medical Technology",
    "Research Company",
    "Innovation Lab",
    "Deep Tech India",
    "Embedded Systems",
    "Medical Devices",
    "Machine Learning",
    "Computer Vision",
    "Robotics",
    "Healthcare Innovation",
    "AI Research",
    "Ananta Labs India",
    "Vadodara",
    "Gujarat"
  ],
  authors: [{ name: "Ananta Labs India" }],
  creator: "Ananta Labs India",
  publisher: "Ananta Labs India",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  openGraph: {
    title: "Ananta Labs India | Chetak AI & Deep-Tech R&D Lab",
    description:
      "Home of Chetak AI — developing next-generation scientific AI, healthcare diagnostic interfaces, embedded systems, and computer vision systems.",
    url: "https://anantalabsindia.org",
    siteName: "Ananta Labs India",
    images: [
      {
        url: "https://anantalabsindia.org/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Ananta Labs India & Chetak AI",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Ananta Labs India | Chetak AI & Deep-Tech R&D Lab",
    description:
      "Home of Chetak AI — developing next-generation scientific AI, healthcare diagnostic interfaces, embedded systems, and computer vision systems.",
    images: ["https://anantalabsindia.org/og-image.jpg"],
  },
  alternates: {
    canonical: "https://anantalabsindia.org",
  },
  verification: {
    google: [
      "pjGOOqyHWs-L-j8NwB54FuUXFsQQf0VWmG5DRXy5qcQ",
      "mDc8M88NAqg3U6x7oVEyXgzD5olTnzSpFdMbWGcp2BE",
    ],
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=2" },
      { url: "/favicon.png?v=2", type: "image/png" },
      { url: "/icon.png?v=2", type: "image/png" },
      { url: "/logo.jpg?v=2", type: "image/jpeg" },
    ],
    shortcut: "/favicon.ico?v=2",
    apple: "/apple-icon.png?v=2",
  },
};

export const viewport: Viewport = {
  themeColor: "#F8FAFC",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Schema.org Structured Data
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Corporation",
    "name": "Ananta Labs India",
    "url": "https://anantalabsindia.org",
    "logo": "https://anantalabsindia.org/logo.jpg",
    "sameAs": ["https://anantalabsindia.org/chetak", "https://chetak.anantalabsindia.org"],
    "brand": {
      "@type": "Brand",
      "name": "Chetak AI",
      "url": "https://anantalabsindia.org/chetak",
      "logo": "https://anantalabsindia.org/chetak-logo.png",
    },
    "description":
      "Ananta Labs India is a founder-led deep-tech R&D lab based in Vadodara, Gujarat, India, developing intelligence for real-world systems across AI, computer vision, medical technology, and manufacturing.",
    "address": {
      "@type": "PostalAddress",
      "addressLocality": "Vadodara",
      "addressRegion": "Gujarat",
      "postalCode": "390001",
      "addressCountry": "IN",
    },
    "contactPoint": {
      "@type": "ContactPoint",
      "telephone": "+91-89807-41150",
      "contactType": "corporate communications",
      "email": "anantalabsindia@gmail.com",
      "availableLanguage": ["English", "Hindi"],
    },
  };

  return (
    <html
      lang="en"
      style={
        {
          "--font-space-grotesk": "'Space Grotesk', system-ui, sans-serif",
          "--font-ibm-plex-sans": "'IBM Plex Sans', system-ui, sans-serif",
          "--font-ibm-plex-mono": "'IBM Plex Mono', ui-monospace, monospace",
        } as React.CSSProperties
      }
    >
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500;600;700&family=IBM+Plex+Sans:wght@300;400;500;600;700&family=Space+Grotesk:wght@300;400;500;600;700&display=swap"
        />
        <link rel="icon" href="/favicon.ico?v=2" sizes="any" />
        <link rel="icon" href="/favicon.png?v=2" type="image/png" />
        <link rel="shortcut icon" href="/favicon.ico?v=2" />
        <link rel="apple-touch-icon" href="/apple-icon.png?v=2" />
        {process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID && (
          <>
            <script
              async
              src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}`}
            />
            <script
              dangerouslySetInnerHTML={{
                __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}');`,
              }}
            />
          </>
        )}
      </head>
      <body className="min-h-screen bg-background text-foreground font-sans antialiased overflow-x-hidden selection:bg-primary/20 selection:text-foreground">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <Script
          id="google-adsense"
          async
          strategy="afterInteractive"
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9120686810691111"
          crossOrigin="anonymous"
        />
        <UnifyEngine />
        <AiChatbot />
        {children}
      </body>
    </html>
  );
}
