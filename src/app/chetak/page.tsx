import type { Metadata, Viewport } from "next";
import ChetakChatInterface from "@/components/chetak/ChetakChatInterface";

export const viewport: Viewport = {
  themeColor: "#0B1120",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: "Chetak AI — Scientific Research, Paper Writing & Journal Finder AI | Ananta Labs India",
  description:
    "Chetak AI by Ananta Labs India is an advanced scientific AI workspace for writing Springer-format research papers, generating publication-grade diagrams & graphs, finding Q1–Q4 journals with Impact Factor & CiteScore, verifying equations, and exporting watermark-free Word (.docx), PDF & LaTeX documents.",
  keywords: [
    "Chetak AI",
    "Chetak",
    "Chetak AI Ananta Labs India",
    "Chetak Research AI",
    "Chetak 1.1",
    "Chetak 1.2",
    "scientific research AI",
    "AI research paper writer",
    "Springer paper generator",
    "journal finder AI",
    "academic humanizer AI",
    "Ananta Labs India",
  ],
  alternates: {
    canonical: "https://anantalabsindia.org/chetak",
  },
  icons: {
    icon: [
      { url: "/chetak-favicon.svg", type: "image/svg+xml" },
      { url: "/chetak-favicon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/chetak-favicon.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/chetak-favicon-48.png",
    apple: "/chetak-apple-icon.png",
  },
  openGraph: {
    title: "Chetak AI — Scientific Research & Paper Writing AI | Ananta Labs India",
    description:
      "Write complete Springer-format research papers, generate scientific diagrams, discover Q1–Q4 journals, and export watermark-free Word, PDF & LaTeX manuscripts with Chetak AI.",
    url: "https://anantalabsindia.org/chetak",
    siteName: "Chetak AI — Ananta Labs India",
    images: [
      {
        url: "https://anantalabsindia.org/chetak-logo.png",
        width: 1200,
        height: 630,
        alt: "Chetak AI by Ananta Labs India",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Chetak AI — Scientific Research & Paper Writing AI | Ananta Labs India",
    description:
      "Scientific paper writing, publication-grade diagrams, Q1–Q4 journal matching, and watermark-free Word/PDF/LaTeX exports powered by Chetak AI.",
    images: ["https://anantalabsindia.org/chetak-logo.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
      "max-video-preview": -1,
    },
  },
};

export default function ChetakPage() {
  const chetakJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Chetak AI",
        alternateName: ["Chetak", "Chetak Scientific AI", "Chetak AI by Ananta Labs India"],
        url: "https://anantalabsindia.org/chetak",
        sameAs: ["https://chetak.anantalabsindia.org"],
        image: "https://anantalabsindia.org/chetak-logo.png",
        applicationCategory: "EducationalApplication",
        operatingSystem: "Web",
        description:
          "Chetak AI is a scientific research and technical writing AI developed by Ananta Labs India, featuring Springer-format paper drafting in Manuscript Canvas, publication-grade diagrams, Q1–Q4 journal discovery, Academic Humanizer, and watermark-free DOCX/PDF/LaTeX exports.",
        creator: {
          "@type": "Organization",
          name: "Ananta Labs India",
          url: "https://anantalabsindia.org",
        },
        offers: [
          {
            "@type": "Offer",
            name: "Chetak AI Free Plan",
            price: "0",
            priceCurrency: "INR",
            description: "20 credits per day renewing every 24 hours upon login with Chetak 1.1 access.",
          },
          {
            "@type": "Offer",
            name: "Chetak AI Pro Plan",
            price: "149",
            priceCurrency: "INR",
            description: "100 credits renewing every 3 hours with full Chetak 1.1 & Chetak 1.2 access.",
          },
          {
            "@type": "Offer",
            name: "Chetak AI Ultra Plan",
            price: "199",
            priceCurrency: "INR",
            description: "220 credits renewing every 1.5 hours with full Chetak 1.1 & Chetak 1.2 access.",
          },
        ],
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Ananta Labs India",
            item: "https://anantalabsindia.org",
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Chetak AI",
            item: "https://anantalabsindia.org/chetak",
          },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "What is Chetak AI?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Chetak AI is a scientific research and technical writing AI platform built by Ananta Labs India. It drafts Springer-format research papers, generates scientific diagrams and graphs, finds matching Q1–Q4 journals with Impact Factor and CiteScore, and exports watermark-free Word (.docx), PDF, and LaTeX files.",
            },
          },
          {
            "@type": "Question",
            name: "Is Chetak AI free to use?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Yes. Chetak AI offers a Free plan with 20 credits renewing every 24 hours upon login, plus Pro (₹149/month for 100 credits every 3 hours) and Ultra (₹199/month for 220 credits every 1.5 hours) plans unlocking Chetak 1.2.",
            },
          },
        ],
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(chetakJsonLd) }}
      />
      <section className="sr-only" aria-label="About Chetak AI">
        <h1>
          Chetak AI — Scientific Research, Paper Writing &amp; Journal Finder AI by Ananta Labs India
        </h1>
        <p>
          Chetak AI is an advanced scientific research and technical writing AI workspace created by
          Ananta Labs India. Built for researchers, engineers, PhD scholars, and students, Chetak AI
          combines multi-agent literature search, Springer-format paper drafting in a live Manuscript
          Canvas, publication-grade scientific diagrams and graphs, SymPy equation verification, and
          watermark-free exports to Microsoft Word (.docx), PDF, LaTeX (.tex), Markdown (.md), and CSV.
        </p>
        <h2>Core Capabilities of Chetak AI</h2>
        <ul>
          <li>
            <strong>Research AI Paper Architect:</strong> Interactive requirement interview that drafts
            complete, publication-ready Springer-format technical manuscripts with an ultra-strong
            Introduction, verified citations, and rendered scientific figures.
          </li>
          <li>
            <strong>Find Journal &amp; Conference Matcher:</strong> Upload a PDF, Word (.docx), or text
            manuscript to discover subject-matching Q1, Q2, Q3, Q4, and Open-Access peer-reviewed
            journals with Impact Factor, CiteScore, APC fees, acceptance timeline, and publication timeline.
          </li>
          <li>
            <strong>General GPT &amp; Academic Humanizer:</strong> Pure technical, mathematical, and
            scientific reasoning with an integrated Academic Humanizer for natural scholarly prose.
          </li>
          <li>
            <strong>Chetak 1.1 &amp; Chetak 1.2 Models:</strong> Start free with 20 credits per day on
            Chetak 1.1, or upgrade to Pro (₹149/month, 100 credits renewing every 3 hours) or Ultra
            (₹199/month, 220 credits renewing every 1.5 hours) to unlock Chetak 1.2 and scientific diagrams.
          </li>
        </ul>
        <nav aria-label="Ananta Labs India Links">
          <a href="https://anantalabsindia.org/">Ananta Labs India Home</a>
          <a href="https://anantalabsindia.org/research">Ananta Research Hub</a>
          <a href="https://anantalabsindia.org/products">Ananta Labs Products</a>
          <a href="https://anantalabsindia.org/knowledge-hub">Knowledge Hub</a>
          <a href="https://anantalabsindia.org/privacy">Privacy Policy</a>
          <a href="https://anantalabsindia.org/terms">Terms of Service</a>
        </nav>
      </section>
      <ChetakChatInterface />
    </>
  );
}
