"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Eye, HeartPulse, Cpu, BookOpen } from "lucide-react";
import { useSiteContent } from "@/lib/useSiteContent";

gsap.registerPlugin(ScrollTrigger);

const ICON_MAP: Record<string, typeof Eye> = {
  Eye,
  HeartPulse,
  Cpu,
  BookOpen,
};

const IMAGE_MAP: Record<string, string> = {
  cv: "/images/home/cap-computer-vision.jpg",
  med: "/images/home/cap-medtech.jpg",
  embedded: "/images/home/hero-slide-1-right.jpg",
  research: "/images/home/hero-slide-2-facility.jpg",
};

const DEFAULT_CAPABILITIES = [
  {
    id: "cv",
    iconName: "Eye",
    title: "Computer Vision",
    description:
      "Custom edge object detection models, temporal violator tracking, face re-identification under noise, and illumination-insensitive structural mapping.",
    metric: "INFERENCE SPEED // 45.2 FPS",
  },
  {
    id: "med",
    iconName: "HeartPulse",
    title: "Medical & Health Technology",
    description:
      "Automated diagnostics fluidics control, physiological landmark mesh mapping, dosha classification (Prakriti Parikshan), and optical skin normalizations.",
    metric: "MESH COMPLIANCE // 98.4%",
  },
  {
    id: "embedded",
    iconName: "Cpu",
    title: "Embedded Systems",
    description:
      "Low-power firmware for microcontroller nodes, sensory aggregation, telemetry relays, and automated prevention hardware trigger relays.",
    metric: "HARDWARE RUNTIME // 99.998%",
  },
  {
    id: "research",
    iconName: "BookOpen",
    title: "Research & Publication",
    description:
      "High-impact IEEE conference papers, co-authored clinical validation trials, GATI 4.0 methodology compliance, and open-source R&D datasets.",
    metric: "IEEE INDEXED // GATI 4.0",
  },
];

export default function Capabilities() {
  const containerRef = useRef<HTMLDivElement>(null);
  const { content } = useSiteContent();

  const sectionTag = content?.capabilities?.sectionTag || "03 // CAPABILITIES";
  const items =
    content?.capabilities?.items && content.capabilities.items.length > 0
      ? content.capabilities.items
      : DEFAULT_CAPABILITIES;

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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
    <section
      id="capabilities"
      ref={containerRef}
      className="relative bg-[#F4F7FA] py-14 sm:py-24 lg:py-28 border-t border-slate-200/70 overflow-hidden"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Centered Two-Tone Section Heading */}
        <div className="text-center max-w-2xl mx-auto mb-12 sm:mb-16 space-y-2.5">
          <span className="inline-block font-mono text-xs uppercase tracking-[0.18em] text-[#0D9488] font-bold">
            {sectionTag}
          </span>
          <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-[#0B172A]">
            Core R&amp;D <span className="text-[#EA7C14]">Capabilities</span>
          </h2>
        </div>

        {/* 4-Column Photographic Capability Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {items.map((item, index) => {
            const IconComponent = ICON_MAP[item.iconName] || Cpu;
            const imageSrc =
              IMAGE_MAP[item.id] || "/images/home/hero-slide-2-facility.jpg";

            return (
              <div
                key={item.id}
                className="group flex flex-col bg-white rounded-xl border border-slate-200/90 overflow-hidden shadow-xs hover:shadow-xl hover:border-[#EA7C14]/50 transition-all duration-300"
              >
                {/* Edge-to-Edge Photograph */}
                <div className="relative aspect-[16/10] sm:aspect-[4/3] w-full overflow-hidden bg-slate-200">
                  <Image
                    src={imageSrc}
                    alt={item.title}
                    fill
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                    className="object-cover object-center group-hover:scale-105 transition-transform duration-500"
                  />
                  {/* Subtle top sector code badge */}
                  <span className="absolute top-3 right-3 font-mono text-[9px] font-bold tracking-widest bg-[#0B172A]/75 text-white px-2 py-0.5 rounded backdrop-blur-sm">
                    0{index + 1}
                  </span>
                </div>

                {/* Overlapping White Title Plaque (mirroring reference sector label) */}
                <div className="relative z-10 -mt-6 mx-4 bg-white rounded-md shadow-md border border-slate-100 px-3 py-2.5 flex items-center justify-center gap-2 text-center">
                  <IconComponent className="h-4 w-4 text-[#EA7C14] shrink-0" />
                  <h3 className="font-display text-sm font-bold text-[#0B172A] leading-tight group-hover:text-[#EA7C14] transition-colors">
                    {item.title}
                  </h3>
                </div>

                {/* Card Body */}
                <div className="flex flex-col flex-1 justify-between px-5 pt-4 pb-5">
                  <p className="font-sans text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                    {item.description}
                  </p>

                  {/* Bottom Metric Bar */}
                  <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="text-[#0D9488] font-bold truncate">
                      {item.metric}
                    </span>
                    <span className="h-2 w-2 rounded-full bg-[#0D9488] shrink-0" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
