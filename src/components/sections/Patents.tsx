"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight } from "lucide-react";
import { useSiteContent } from "@/lib/useSiteContent";

gsap.registerPlugin(ScrollTrigger);

const seals = [
  {
    id: "in-patent",
    category: "INTELLECTUAL PROPERTY",
    title: "IN Patent Filings",
    org: "Indian Patent Office (IPO)",
    desc: "State-filed patents covering automated prevention hardware triggers, sanitization controllers, and edge neural networks.",
    tag: "REG_IN // FILED",
  },
  {
    id: "pct-patent",
    category: "GLOBAL COMPLIANCE",
    title: "PCT Filings",
    org: "World Intellectual Property Org",
    desc: "International PCT patent filings extending local computer vision and diagnostic systems to global jurisdictions.",
    tag: "WIPO_PCT // ACTIVE",
  },
  {
    id: "ieee-pub",
    category: "ACADEMIC LITERATURE",
    title: "IEEE Publications",
    org: "IEEE Xplore Library",
    desc: "Peer-reviewed journals and conference papers in computer vision and health diagnostics, co-authored with Parul University.",
    tag: "IEEE_INDEX // PUBLISHED",
  },
  {
    id: "icreate",
    category: "INCUBATION STAGE",
    title: "iCreate Ecosystem",
    org: "Technology Business Incubator",
    desc: "Official partnership and workspace incubation in Gujarat's premier deep-tech innovation catalyst environment.",
    tag: "IC_GUJ // PARTNER",
  },
];

const ecosystemPartners = [
  { name: "Parul University", subtitle: "Academic Co-Authorship" },
  { name: "GATI 4.0 Framework", subtitle: "National Pilot Guidelines" },
  { name: "IEEE Xplore", subtitle: "Peer-Reviewed Research" },
  { name: "iCreate Gujarat", subtitle: "Deep-Tech Incubation" },
  { name: "Indian Patent Office", subtitle: "Domestic IP Filings" },
  { name: "WIPO PCT", subtitle: "International Filings" },
];

export default function Patents() {
  const containerRef = useRef<HTMLDivElement>(null);
  const { content } = useSiteContent();
  const patentItems = content?.patents?.items?.length
    ? content.patents.items
    : seals;
  const sectionTag =
    content?.patents?.sectionTag || "04 // RECOGNITION & INTELLECTUAL PROPERTY";

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (prefersReducedMotion || !containerRef.current) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        containerRef.current,
        { y: 32, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.85,
          ease: "power2.out",
          scrollTrigger: {
            trigger: containerRef.current,
            start: "top 85%",
            toggleActions: "play none none none",
          },
        }
      );
    }, containerRef);

    return () => ctx.revert();
  }, []);

  return (
    <div id="patents" ref={containerRef} className="w-full">
      {/* ==================== PART A: FLOATING WHITE IP & QUALITY CARD ==================== */}
      <section className="relative py-24 sm:py-32 overflow-hidden bg-[#0B172A]">
        {/* Blurred Laboratory Background */}
        <div className="absolute inset-0 pointer-events-none">
          <Image
            src="/images/home/cap-medtech.jpg"
            alt="Precision R&D metrology and cleanroom laboratory"
            fill
            sizes="100vw"
            className="object-cover object-center blur-[2px] scale-105"
          />
          <div className="absolute inset-0 bg-[#0B172A]/45" />
        </div>

        <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-6">
          {/* Grand White Corporate Card */}
          <div className="relative bg-white rounded-2xl shadow-2xl p-6 sm:p-10 lg:p-12">
            {/* Overlapping Top-Center Corporate Logo Tab */}
            <div className="absolute left-1/2 -translate-x-1/2 -top-10 sm:-top-11 bg-white px-7 py-3 rounded-t-2xl shadow-md border border-b-0 border-slate-100 flex items-center gap-3 whitespace-nowrap">
              <div className="h-9 w-9 rounded-lg overflow-hidden border border-slate-200 shrink-0">
                <img
                  src="/logo.jpg?v=2"
                  alt="Ananta Labs India"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex flex-col leading-none">
                <span className="font-display text-sm font-bold tracking-[0.06em] text-[#EA7C14]">
                  ANANTA LABS
                </span>
                <span className="font-sans text-[9px] font-semibold tracking-[0.16em] text-[#0B172A] uppercase mt-1">
                  INDIA
                </span>
              </div>
            </div>

            {/* Card Content Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start pt-4">
              {/* Left 7 Cols: IP Statement + 2x2 Patent Grid */}
              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-2.5">
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#0D9488] font-bold block">
                    {sectionTag}
                  </span>
                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B172A] uppercase tracking-tight">
                    Recognition &amp; Intellectual Property
                  </h2>
                  <p className="font-sans text-xs sm:text-sm text-slate-600 leading-relaxed">
                    <strong className="text-[#EA7C14]">Ananta Labs India</strong> operates at the convergence of advanced software intelligence and high-precision physical hardware, backed by active domestic and international filings, peer-reviewed research, and institutional incubation.
                  </p>
                </div>

                {/* 2x2 Patent & Recognition Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {patentItems.map((seal) => (
                    <div
                      key={seal.id}
                      className="rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-white hover:border-[#EA7C14] p-4 sm:p-5 flex flex-col justify-between transition-all duration-200 shadow-2xs group"
                    >
                      <div className="space-y-2">
                        <span className="font-mono text-[9px] text-[#EA7C14] font-bold uppercase tracking-wider block">
                          {seal.category}
                        </span>
                        <h3 className="font-display text-base font-bold text-[#0B172A] group-hover:text-[#EA7C14] transition-colors">
                          {seal.title}
                        </h3>
                        <span className="font-mono text-[10px] text-slate-500 block font-medium">
                          {seal.org}
                        </span>
                        <p className="font-sans text-xs text-slate-600 leading-relaxed pt-1">
                          {seal.desc}
                        </p>
                      </div>

                      <div className="pt-3 mt-4 border-t border-slate-200/70 font-mono text-[9px] text-[#0D9488] flex items-center gap-2 font-bold">
                        <span className="h-2 w-2 rounded-full bg-[#0D9488] animate-pulse" />
                        <span>{seal.tag}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right 5 Cols: Dual Tall Vertical Metrology & QA Photos */}
              <div className="lg:col-span-5 grid grid-cols-2 gap-4 lg:pt-2">
                <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden shadow-md border border-slate-200 bg-slate-100">
                  <Image
                    src="/images/home/hero-slide-1-center.jpg"
                    alt="Engineer calibrating precision stainless-steel medical assembly"
                    fill
                    sizes="(max-width: 1024px) 50vw, 22vw"
                    className="object-cover object-center"
                  />
                </div>
                <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden shadow-md border border-slate-200 bg-slate-100">
                  <Image
                    src="/images/home/hero-slide-1-right.jpg"
                    alt="Engineer testing custom embedded hardware module"
                    fill
                    sizes="(max-width: 1024px) 50vw, 22vw"
                    className="object-cover object-center"
                  />
                </div>
              </div>
            </div>

            {/* Bottom Centered Corporate CTA */}
            <div className="mt-10 text-center">
              <Link
                href="/research"
                className="inline-flex items-center gap-2 bg-[#EA7C14] hover:bg-[#D96B08] text-white px-8 py-3 rounded-md font-sans text-sm font-semibold tracking-wide transition-colors shadow-sm"
              >
                Explore Research Hub
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== PART B: INSTITUTIONAL & ACADEMIC ECOSYSTEM STRIP ==================== */}
      <section className="bg-white py-14 sm:py-16 border-b border-slate-200/70">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h3 className="text-center font-display text-2xl sm:text-3xl font-bold text-[#0B172A] mb-8 sm:mb-10">
            Institutional &amp; Academic{" "}
            <span className="text-[#EA7C14]">Ecosystem</span>
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {ecosystemPartners.map((partner) => (
              <div
                key={partner.name}
                className="flex flex-col items-center justify-center text-center border border-slate-200 rounded-lg px-4 py-5 bg-white hover:border-[#0D9488] hover:shadow-sm transition-all duration-200"
              >
                <span className="font-display text-xs sm:text-sm font-bold text-[#0B172A] leading-tight">
                  {partner.name}
                </span>
                <span className="font-mono text-[9px] text-slate-500 mt-1.5 leading-snug">
                  {partner.subtitle}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
