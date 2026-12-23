"use client";

import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import Navbar from "@/components/ui/Navbar";
import Footer from "@/components/ui/Footer";

const quickLinks = [
  { label: "Products", href: "/products" },
  { label: "Knowledge Hub", href: "/knowledge-hub" },
  { label: "Research Hub", href: "/research" },
  { label: "Chetak AI", href: "/chetak" },
];

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7FA] text-[#0F172A]">
      <Navbar />

      <main className="flex-1 flex items-center justify-center px-4 pt-28 pb-20">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-lg p-8 sm:p-12 text-center space-y-6">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-[#EA7C14]/10 border border-[#EA7C14]/30 text-[#EA7C14]">
            <Compass className="h-7 w-7" />
          </div>

          <div className="space-y-2">
            <span className="inline-block font-mono text-[11px] uppercase tracking-[0.2em] text-[#EA7C14] font-bold">
              Page Not Found
            </span>
            <h1 className="font-display text-6xl font-extrabold tracking-tight text-[#0B172A]">
              404
            </h1>
            <p className="font-sans text-sm text-slate-600 leading-relaxed pt-2">
              The deep-tech resource you are looking for may have moved, been archived, or does not exist at this URL.
            </p>
          </div>

          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-[#EA7C14] hover:bg-[#D96B08] px-7 py-3 font-sans text-xs sm:text-sm font-semibold text-white transition-colors shadow-sm"
            >
              <ArrowLeft className="h-4 w-4" />
              Return to Home
            </Link>
          </div>

          <div className="pt-6 border-t border-slate-100">
            <span className="block font-mono text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-3">
              Explore Ananta Labs India
            </span>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {quickLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="px-3.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 hover:border-[#0D9488] hover:text-[#0D9488] text-xs font-semibold text-[#0B172A] transition-colors"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
