"use client";

import { useState, useEffect } from "react";
import { Search, Link2, Printer, Check } from "lucide-react";
import Navbar from "@/components/ui/Navbar";
import PageHeroBanner from "@/components/ui/PageHeroBanner";
import Footer from "@/components/ui/Footer";
import BackToTop from "@/components/ui/BackToTop";

type Section = {
  id: string;
  title: string;
  content: string;
  details: string[];
};

const sections: Section[] = [
  {
    id: "info-collect",
    title: "1. Information We Collect",
    content: "We collect information to provide better services to our users and collaborators. This is split into personal credentials you submit and technical device parameters logged automatically during access.",
    details: [
      "Personal Information: Name, Email Address, Phone Number, Company/Organization Name, Dispatch/Shipping Address, and Job Title provided during inquiries or newsletter subscriptions.",
      "Technical Details: IP Address, Browser User Agent, Operating System details, Device type, Screen resolution parameters, Cookie identifiers, Analytics metrics, and standard server log archives."
    ]
  },
  {
    id: "use-info",
    title: "2. How We Use Your Information",
    content: "Ananta Labs India utilizes collected telemetry data for organizational, regulatory, and research operations.",
    details: [
      "Maintaining, analyzing, and improving overall website loading speeds and responsiveness.",
      "Responding to clinical inquiries, mechatronic requests, and customer support requisitions.",
      "Facilitating clinical research collaborations with academic institutions and clinical partners.",
      "Processing recruitment applications and managing active talent acquisitions.",
      "Sending product release bulletins, safety updates, and legal/regulatory compliance warnings."
    ]
  },
  {
    id: "cookies",
    title: "3. Cookies Policy",
    content: "Cookies are small text structures stored on your device. We use them for core session handling, setting performance states, and understanding site navigation patterns.",
    details: [
      "Essential Cookies: Mandatory session structures required to navigate secure dashboards (e.g., /admin console keys).",
      "Analytics Cookies: Track page visitation duration and bounce ratios anonymously.",
      "Management: You can inspect, block, or clear cookies through your browser settings. Restricting them may disable certain operational sections."
    ]
  },
  {
    id: "third-parties",
    title: "4. Third Party Services",
    content: "We engage verified external partners to support website delivery. These third parties operate under independent privacy regulations.",
    details: [
      "Analytics & Assets: Google Analytics (visitation metrics), Google Fonts (typography structures).",
      "Network Infrastructure: Cloudflare (content delivery network and DDoS security shielding).",
      "Note: We do not sell or trade personal information data files to external brokers."
    ]
  },
  {
    id: "security",
    title: "5. Data Security",
    content: "We enforce high-security standards to safeguard customer data against unauthorized access, alterations, or destruction.",
    details: [
      "SSL/TLS secure socket layer encryption across all active routes and API headers.",
      "Restricted role-based database authentication permissions (e.g. secure admin login tokens).",
      "Regular automated data backups and persistent server scanning protocols."
    ]
  },
  {
    id: "retention",
    title: "6. Data Retention",
    content: "We store personal parameters only as long as necessary to fulfill specific operational inquiries, research contracts, or standard legal/auditing requirements.",
    details: [
      "Requisition details remain archived in local databases for customer support references.",
      "Marketing newsletter identifiers are retained until you trigger the unsubscribe check."
    ]
  },
  {
    id: "rights",
    title: "7. User Rights",
    content: "Under applicable Indian data protection frameworks, you hold structural rights regarding your personal information records.",
    details: [
      "Right to access, correct, or request the deletion of your archived records.",
      "Right to withdraw consent for active data processing or opt-out of marketing circulars.",
      "To execute these options, submit a request directly to our clinical operations team."
    ]
  },
  {
    id: "children",
    title: "8. Children's Privacy",
    content: "Our services are engineered for adult researchers, medical students, and clinical institutions. We do not intentionally compile information from individuals under 13 years of age.",
    details: [
      "If we discover records of children under 13, they are permanently purged from database files."
    ]
  },
  {
    id: "international",
    title: "9. International Users",
    content: "Ananta Labs India is based in India. By accessing this platform, international visitors acknowledge that information transfers are governed under the laws of India.",
    details: [
      "Data hosting and encryption architectures strictly follow local IT laws."
    ]
  },
  {
    id: "changes",
    title: "10. Changes to Policy",
    content: "We periodically modify this policy to align with clinical product rollouts or legislative shifts.",
    details: [
      "All updates are marked with a revised date at the top of this document. Continued usage constitutes acceptance."
    ]
  },
  {
    id: "contact",
    title: "11. Contact Us",
    content: "For inquiries regarding this privacy framework or to inspect archived data, contact our operations desk:",
    details: [
      "Company: Ananta Labs India",
      "Email Address: contact@anantalabsindia.com",
      "Corporate Portal: www.anantalabsindia.com"
    ]
  }
];

export default function PrivacyPolicy() {
  const [searchQuery, setSearchQuery] = useState("");
  const [scrollProgress, setScrollProgress] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const handleScroll = () => {
      const totalScroll = document.documentElement.scrollHeight - window.innerHeight;
      if (totalScroll > 0) {
        setScrollProgress((window.scrollY / totalScroll) * 100);
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const handleCopyLink = (id: string) => {
    if (typeof window !== "undefined") {
      const url = `${window.location.origin}/privacy#${id}`;
      navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const filteredSections = sections.filter(
    (sec) =>
      sec.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      sec.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
      sec.details.some((det) => det.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#0F172A] font-sans selection:bg-[#0D9488]/20 relative">
      {/* JSON-LD Legal Schema */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebPage",
            "name": "Privacy Policy - Ananta Labs India",
            "description": "Privacy policy and data safeguarding guidelines of Ananta Labs India.",
            "publisher": {
              "@type": "Organization",
              "name": "Ananta Labs India"
            }
          }),
        }}
      />

      {/* Top Scroll Progress Bar */}
      <div
        className="fixed top-0 left-0 h-1 bg-[#EA7C14] z-50 transition-all duration-75 print:hidden"
        style={{ width: `${scrollProgress}%` }}
      />

      <div className="print:hidden">
        <Navbar />
      </div>

      <PageHeroBanner
        eyebrow="Legal & Data Governance"
        title="Privacy"
        highlight="Policy"
        subtitle="Your privacy is important to us. Last Updated: July 31, 2026 · Jurisdiction: India."
        imageSrc="/images/home/hero-slide-2-facility.jpg"
        imageAlt="Ananta Labs India research headquarters"
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Legal" },
          { label: "Privacy Policy" },
        ]}
        rightSlot={
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 rounded-md bg-white/10 hover:bg-[#EA7C14] border border-white/25 hover:border-[#EA7C14] px-4 py-2.5 text-xs font-semibold text-white backdrop-blur-sm transition-colors cursor-pointer print:hidden"
            title="Print Document"
          >
            <Printer className="h-4 w-4" />
            <span>Print Policy</span>
          </button>
        }
      />

      {/* Main Content Body */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
        {/* Left Sidebar: Search & Table of Contents */}
        <aside className="lg:col-span-3 lg:block hidden sticky top-28 h-fit space-y-5 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-5">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 pl-9 pr-4 py-2 text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488]"
                placeholder="Search policy..."
              />
            </div>

            <div className="space-y-3">
              <h3 className="text-[10px] font-mono font-bold text-[#EA7C14] uppercase tracking-widest border-b border-slate-200 pb-2">
                Table of Contents
              </h3>
              <ul className="text-xs space-y-2 font-sans">
                {sections.map((sec) => (
                  <li key={sec.id}>
                    <a
                      href={`#${sec.id}`}
                      className="block text-slate-600 hover:text-[#0D9488] transition-colors leading-snug font-medium"
                    >
                      {sec.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </aside>

        {/* Right Column: Legal Clauses */}
        <main className="lg:col-span-9 space-y-5 text-left print:col-span-12">
          {/* Mobile search & section jump */}
          <div className="lg:hidden print:hidden mb-4 space-y-2.5">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-4 py-2.5 text-base sm:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D9488]"
                placeholder="Search policy..."
              />
            </div>
            <select
              aria-label="Jump to policy section"
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                const el = document.getElementById(e.target.value);
                if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-[#0B172A] focus:outline-none focus:border-[#0D9488]"
            >
              <option value="">Jump to section...</option>
              {sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.title}
                </option>
              ))}
            </select>
          </div>

          {filteredSections.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl text-center py-12 text-slate-500 font-mono text-xs">
              NO MATCHES FOUND FOR YOUR SEARCH QUERY.
            </div>
          ) : (
            filteredSections.map((sec) => (
              <article
                key={sec.id}
                id={sec.id}
                className="scroll-mt-28 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-xs space-y-4 print:shadow-none print:border-slate-300"
              >
                <div className="flex items-center justify-between gap-3 group">
                  <h2 className="font-display text-lg sm:text-xl font-bold text-[#0B172A]">
                    {sec.title}
                  </h2>
                  <button
                    type="button"
                    onClick={() => handleCopyLink(sec.id)}
                    className="opacity-70 group-hover:opacity-100 transition-opacity h-8 w-8 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-[#0D9488] hover:border-[#0D9488] cursor-pointer print:hidden shrink-0"
                    title="Copy Anchor Link"
                  >
                    {copiedId === sec.id ? (
                      <Check className="h-3.5 w-3.5 text-[#0D9488]" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <p className="font-sans text-sm text-slate-700 leading-relaxed">
                  {sec.content}
                </p>

                <ul className="space-y-2.5 pl-4 border-l-2 border-[#0D9488]/40">
                  {sec.details.map((detail, idx) => (
                    <li key={idx} className="flex gap-2.5 items-start">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#0D9488] mt-2 shrink-0 print:bg-black" />
                      <span className="font-sans text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                        {detail}
                      </span>
                    </li>
                  ))}
                </ul>
              </article>
            ))
          )}
        </main>
      </div>

      <div className="print:hidden">
        <Footer />
        <BackToTop />
      </div>

      <style jsx global>{`
        @media print {
          body {
            background-color: #ffffff !important;
            color: #000000 !important;
          }
          h1, h2, h3, h4, h5, h6 {
            color: #000000 !important;
          }
          article {
            page-break-inside: avoid;
          }
        }
      `}</style>
    </div>
  );
}
