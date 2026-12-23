"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight } from "lucide-react";
import { useSiteContent } from "@/lib/useSiteContent";

gsap.registerPlugin(ScrollTrigger);

export default function Manifesto() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const { content } = useSiteContent();
  const manifestoData = content?.manifesto;

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion || !sectionRef.current) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        sectionRef.current,
        { y: 32, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.85,
          ease: "power2.out",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 85%",
            toggleActions: "play none none none",
          },
        }
      );
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  const handleScrollToCapabilities = () => {
    const el = document.getElementById("capabilities");
    if (el) {
      const targetPosition = el.getBoundingClientRect().top + window.scrollY - 80;
      window.scrollTo({ top: targetPosition, behavior: "smooth" });
    }
  };

  return (
    <section
      id="manifesto"
      ref={sectionRef}
      className="relative bg-white py-14 sm:py-24 lg:py-28 overflow-hidden"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-center">
          {/* Left Column: Signature Oval Visual with Amber Crescent & Pill Badge */}
          <div className="lg:col-span-5 flex justify-center">
            <div className="relative w-full max-w-[260px] sm:max-w-[340px] lg:max-w-[380px] aspect-[4/5] mx-auto">
              {/* Sweeping amber-orange right crescent border */}
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-[50%/45%] bg-[#EA7C14] translate-x-2.5 sm:translate-x-3.5 translate-y-1.5"
              />

              {/* Tall oval-masked lab image */}
              <div className="relative w-full h-full rounded-[50%/45%] overflow-hidden bg-[#0B172A] shadow-2xl border-2 border-white">
                <Image
                  src="/images/home/hero-slide-1-left.jpg"
                  alt="Precision optical calibration apparatus in Ananta Labs R&D facility"
                  fill
                  sizes="(max-width: 1024px) 90vw, 380px"
                  className="object-cover object-center"
                />
              </div>

              {/* Overlapping amber pill badge */}
              <div className="absolute bottom-4 sm:bottom-7 left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 sm:-left-3 z-20 inline-flex items-center gap-2 rounded-full bg-[#EA7C14] px-4 sm:px-6 py-2 sm:py-2.5 text-white font-sans text-[11px] sm:text-sm font-semibold shadow-lg whitespace-nowrap">
                <span>Founder-Led Deep-Tech R&amp;D</span>
              </div>
            </div>
          </div>

          {/* Right Column: Corporate Welcome, Manifesto Narrative & Spec Grid */}
          <div className="lg:col-span-7 space-y-6">
            <div className="space-y-3">
              <span className="inline-block font-mono text-xs uppercase tracking-[0.18em] text-[#0D9488] font-bold">
                {manifestoData?.tagline || "01 // MANIFESTO"}
              </span>
              <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-[#0B172A] leading-tight">
                Welcome to{" "}
                <span className="text-[#EA7C14]">Ananta Labs India</span>
              </h2>
            </div>

            {/* Executive Pull-Quote */}
            <blockquote className="border-l-4 border-[#0D9488] pl-5 py-1 font-display text-base sm:text-lg font-semibold text-[#0B172A] leading-snug bg-[#F4F7FA]/80 rounded-r-lg pr-4">
              {manifestoData?.pullQuote ||
                `"We engineer intelligence for the physical world. Where pixels meet hardware, and algorithms drive real-world impact."`}
            </blockquote>

            {/* Narrative Paragraphs */}
            <div className="space-y-4 font-sans text-slate-600 text-sm sm:text-[15px] leading-relaxed">
              <p>
                {manifestoData?.p1 ||
                  "Ananta Labs India is a founder-led, deep-tech research and development laboratory based in Vadodara, Gujarat. We operate at the convergence of advanced software intelligence and high-precision physical hardware, rejecting speculative hype in favor of deployed, verifiable solutions."}
              </p>
              <p>
                {manifestoData?.p2 ||
                  "Our research team specializes in building lightweight, state-of-the-art computer vision models, medical diagnostics hardware, embedded control modules, and mechanical automation systems. We collaborate closely with premier academic institutions and manufacturing leaders to deploy production-ready technology directly to the field."}
              </p>
              <p>
                {manifestoData?.p3 ||
                  "From automated healthcare fluidics and computerized pulse diagnostics (Prakriti Parikshan) to high-speed visual inspection pipelines, our focus is absolute: engineering robust intelligence that works under noisy, variable real-world conditions."}
              </p>
            </div>

            {/* Compact Specification Grid */}
            {(() => {
              const filteredSpecs = (manifestoData?.specs || []).filter(
                (spec) =>
                  !/academic alignment/i.test(spec.label) &&
                  !/parul university/i.test(spec.value)
              );
              return (
                filteredSpecs.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    {filteredSpecs.map((spec, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 bg-[#F4F7FA] px-3.5 py-2.5"
                      >
                        <span className="block font-mono text-[9px] tracking-wider text-[#0D9488] uppercase font-bold">
                          {spec.label}
                        </span>
                        <span className="block font-sans text-[11px] font-semibold text-[#0B172A] mt-0.5 leading-snug">
                          {spec.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              );
            })()}

            {/* CTA */}
            <div className="pt-2">
              <button
                type="button"
                onClick={handleScrollToCapabilities}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#EA7C14] hover:bg-[#D96B08] text-white px-7 py-3 rounded-md font-sans text-sm font-semibold tracking-wide transition-colors cursor-pointer shadow-sm"
              >
                Explore Capabilities
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
