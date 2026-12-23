"use client";

import { Target, Eye, Cpu, ShieldCheck, Layers } from "lucide-react";

const processSteps = [
  {
    num: "01",
    title: "Problem Framing",
    icon: Target,
    desktopPos: "lg:left-[3%] lg:top-[225px]",
  },
  {
    num: "02",
    title: "AI & Vision R&D",
    icon: Eye,
    desktopPos: "lg:left-[22%] lg:top-[82px]",
  },
  {
    num: "03",
    title: "Hardware Prototyping",
    icon: Cpu,
    desktopPos: "lg:left-1/2 lg:-translate-x-1/2 lg:top-[12px]",
  },
  {
    num: "04",
    title: "Clinical & Field Validation",
    icon: ShieldCheck,
    desktopPos: "lg:right-[22%] lg:top-[82px]",
  },
  {
    num: "05",
    title: "Production Deployment",
    icon: Layers,
    desktopPos: "lg:right-[3%] lg:top-[225px]",
  },
];

export default function RDProcessArc() {
  return (
    <section
      aria-labelledby="rd-process-heading"
      className="relative bg-white py-16 sm:py-24 border-t border-slate-100 overflow-hidden"
    >
      {/* Subtle World Map Silhouette Background */}
      <div
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-45"
      >
        <svg
          viewBox="0 0 1200 480"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full max-w-6xl h-auto text-[#DDE6EE]"
        >
          {/* Stylized geometric continent clusters */}
          <path
            d="M120 130c35-35 95-45 145-25 32 13 62 35 72 62-22 18-48 25-65 45-18 22-12 52-35 66-26 16-58-12-78-38-25-32-55-72-39-110Z"
            fill="currentColor"
          />
          <path
            d="M275 280c24-12 58 6 66 36 8 30-6 78-28 106-18 22-42 6-46-24-4-28-18-62-12-88 4-16 10-25 20-30Z"
            fill="currentColor"
          />
          <path
            d="M525 110c38-28 105-32 145-8 24 14 28 40 16 58-18 26-62 32-104 28-38-4-78-24-75-52 1-10 8-19 18-26Z"
            fill="currentColor"
          />
          <path
            d="M555 215c36-18 92-10 116 24 22 32 16 95-12 132-24 32-62 42-86 18-26-26-44-76-40-124 2-24 10-42 22-50Z"
            fill="currentColor"
          />
          <path
            d="M715 95c68-30 185-28 260 12 42 22 72 62 56 96-14 28-56 38-96 46-32 6-52 28-76 34-28 8-62-8-82-34-22-28-64-32-88-58-24-26-14-78 26-96Z"
            fill="currentColor"
          />
          <path
            d="M930 325c34-14 82 2 98 32 14 26 2 62-28 70-28 8-66-10-80-36-12-24-8-58 10-66Z"
            fill="currentColor"
          />
        </svg>
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Centered Two-Tone Corporate Heading */}
        <div className="text-center max-w-2xl mx-auto mb-12 sm:mb-14">
          <span className="inline-block font-mono text-xs uppercase tracking-[0.18em] text-[#0D9488] font-bold mb-2">
            End-to-End Methodology
          </span>
          <h2
            id="rd-process-heading"
            className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-[#0B172A]"
          >
            R&amp;D Engineering <span className="text-[#EA7C14]">Process</span>
          </h2>
        </div>

        {/* Desktop Symmetric Parabolic Arc Layout */}
        <div className="hidden lg:block relative h-[440px] max-w-5xl mx-auto">
          {/* Subtle connecting dashed arc */}
          <svg
            aria-hidden="true"
            viewBox="0 0 1000 380"
            className="absolute inset-x-0 top-[72px] w-full h-[300px] pointer-events-none"
            fill="none"
          >
            <path
              d="M 85 270 Q 500 -70 915 270"
              stroke="#CBD5E1"
              strokeWidth="2"
              strokeDasharray="6 6"
            />
          </svg>

          {/* 5 Stepped Navy Circular Badges */}
          {processSteps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.num}
                className={`absolute ${step.desktopPos} flex flex-col items-center text-center w-[180px] group`}
              >
                <span className="font-display text-2xl font-bold text-[#EA7C14] leading-none">
                  {step.num}
                </span>
                <span className="font-display text-sm font-bold text-[#0B172A] mt-1 leading-tight min-h-[34px] flex items-center justify-center">
                  {step.title}
                </span>
                {/* Thin vertical connector tick */}
                <div className="flex flex-col items-center my-2">
                  <span className="w-2.5 h-[2px] bg-[#0B172A]" />
                  <span className="w-[2px] h-6 bg-[#0B172A]" />
                </div>
                {/* Navy Icon Circle */}
                <div className="flex h-24 w-24 items-center justify-center rounded-full bg-[#16274B] border-[5px] border-[#243B6B] text-[#EA7C14] shadow-xl group-hover:scale-105 group-hover:border-[#EA7C14] transition-all duration-300">
                  <Icon className="h-9 w-9 stroke-[1.75]" />
                </div>
              </div>
            );
          })}

          {/* Centered Rising White/Ice-Blue Semicircle */}
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[500px] h-[230px] rounded-t-full bg-[#F4F8FB] border border-b-0 border-slate-200/90 shadow-[0_-8px_30px_rgba(11,23,42,0.06)] flex flex-col items-center justify-center pt-8 px-8 text-center">
            <div className="h-14 w-14 rounded-xl overflow-hidden border border-slate-200 bg-white shadow-sm mb-3">
              <img
                src="/logo.jpg?v=2"
                alt="Ananta Labs India"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="w-36 h-[2px] bg-[#EA7C14] rounded-full mb-3" />
            <span className="font-display text-2xl font-bold tracking-[0.06em] text-[#EA7C14] leading-none">
              ANANTA LABS
            </span>
            <span className="font-sans text-sm font-bold text-[#0B172A] mt-1.5">
              India · Deep-Tech R&amp;D Lab
            </span>
          </div>
        </div>

        {/* Tablet & Mobile Connected Vertical Process Timeline + Semicircle Hub */}
        <div className="lg:hidden space-y-6 max-w-md sm:max-w-xl mx-auto">
          <div className="relative pl-4 sm:pl-6 space-y-4">
            {/* Dashed vertical timeline rail */}
            <div
              aria-hidden="true"
              className="absolute left-[42px] sm:left-[50px] top-6 bottom-6 w-[2px] border-l-2 border-dashed border-slate-300"
            />
            {processSteps.map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.num}
                  className="relative flex items-center gap-4 rounded-xl border border-slate-200 bg-[#F4F8FB] p-3.5 sm:p-4 shadow-2xs"
                >
                  <div className="relative z-10 flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#16274B] border-[4px] border-[#243B6B] text-[#EA7C14] shadow-md">
                    <Icon className="h-6 w-6 stroke-[1.75]" />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="font-display text-sm font-bold text-[#EA7C14] leading-none">
                      STEP {step.num}
                    </span>
                    <h3 className="font-display text-base font-bold text-[#0B172A] mt-1 leading-snug">
                      {step.title}
                    </h3>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Compact Centered Rising Semicircle Brand Hub */}
          <div className="mx-auto w-full max-w-[340px] h-[165px] rounded-t-full bg-[#F4F8FB] border border-b-0 border-slate-200/90 shadow-[0_-6px_22px_rgba(11,23,42,0.06)] flex flex-col items-center justify-center pt-5 px-6 text-center">
            <div className="h-11 w-11 rounded-lg overflow-hidden border border-slate-200 bg-white shadow-xs mb-2">
              <img
                src="/logo.jpg?v=2"
                alt="Ananta Labs India"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="w-24 h-[2px] bg-[#EA7C14] rounded-full mb-2" />
            <span className="font-display text-lg font-bold tracking-[0.06em] text-[#EA7C14] leading-none">
              ANANTA LABS
            </span>
            <span className="font-sans text-xs font-bold text-[#0B172A] mt-1">
              India · Deep-Tech R&amp;D Lab
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
