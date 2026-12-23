"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, ArrowRight } from "lucide-react";
import { useSiteContent } from "@/lib/useSiteContent";

const SLIDE_COUNT = 3;
const AUTO_INTERVAL_MS = 6500;

export default function Hero() {
  const { content } = useSiteContent();
  const heroData = content?.hero;

  const [activeSlide, setActiveSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const nextSlide = useCallback(() => {
    setActiveSlide((prev) => (prev + 1) % SLIDE_COUNT);
  }, []);

  const prevSlide = useCallback(() => {
    setActiveSlide((prev) => (prev - 1 + SLIDE_COUNT) % SLIDE_COUNT);
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const diff = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(diff) > 45) {
      if (diff < 0) nextSlide();
      else prevSlide();
    }
  };

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isPaused || prefersReducedMotion) return;

    const timer = setInterval(nextSlide, AUTO_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [isPaused, nextSlide]);

  const handleScrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      const targetPosition = el.getBoundingClientRect().top + window.scrollY - 80;
      window.scrollTo({
        top: targetPosition,
        behavior: "smooth",
      });
      window.history.pushState(null, "", `#${id}`);
    }
  };

  const eyebrow = heroData?.eyebrow || "Deep-Tech R&D · Vadodara, Gujarat, India";
  const titleLine1 = heroData?.titleLine1 || "Engineering intelligence";
  const titleLine2 = heroData?.titleLine2 || "for real-world systems.";
  const description =
    heroData?.description ||
    "Developing state-of-the-art computer vision models, medical diagnostics hardware, and automated manufacturing pipelines for industry and academia.";
  const primaryCtaText =
    !heroData?.primaryCtaText || heroData.primaryCtaText === "View Flagship Systems"
      ? "Explore Capabilities"
      : heroData.primaryCtaText;
  const secondaryCtaText = heroData?.secondaryCtaText || "Patents & Recognition";

  return (
    <section
      id="home"
      className="relative w-full pt-[60px] sm:pt-[68px] bg-[#0B172A] overflow-hidden"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="relative w-full min-h-[540px] sm:min-h-[600px] sm:h-[82vh] max-h-[820px] overflow-hidden">
        {/* ==================== SLIDE 1: 3-Panel Slanted Engineering Triptych ==================== */}
        <div
          className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
            activeSlide === 0 ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
          }`}
          aria-hidden={activeSlide !== 0}
        >
          <div className="relative w-full h-full bg-[#0B172A]">
            {/* Desktop 3-panel slanted triptych */}
            <div className="hidden md:block absolute inset-0">
              {/* Left panel */}
              <div className="absolute inset-y-0 left-0 w-[39%] hero-slant-left overflow-hidden z-10">
                <Image
                  src="/images/home/hero-slide-1-left.jpg"
                  alt="Optical machine-vision calibration lens array"
                  fill
                  priority
                  sizes="40vw"
                  className="object-cover object-center"
                />
              </div>

              {/* Center panel */}
              <div className="absolute inset-y-0 left-[29%] w-[42%] hero-slant-center overflow-hidden z-20">
                <Image
                  src="/images/home/hero-slide-1-center.jpg"
                  alt="Precision stainless-steel medical fluidics manifold"
                  fill
                  priority
                  sizes="44vw"
                  className="object-cover object-center"
                />
              </div>

              {/* Right panel */}
              <div className="absolute inset-y-0 right-0 w-[39%] hero-slant-right overflow-hidden z-10">
                <Image
                  src="/images/home/hero-slide-1-right.jpg"
                  alt="Embedded AI circuit board and robotic optical sensor head"
                  fill
                  priority
                  sizes="40vw"
                  className="object-cover object-center"
                />
              </div>
            </div>

            {/* Mobile stacked triptych background */}
            <div className="md:hidden grid grid-cols-3 absolute inset-0 gap-1 bg-[#0B172A]">
              <div className="relative h-full overflow-hidden">
                <Image
                  src="/images/home/hero-slide-1-left.jpg"
                  alt="Optical vision array"
                  fill
                  priority
                  sizes="34vw"
                  className="object-cover"
                />
              </div>
              <div className="relative h-full overflow-hidden">
                <Image
                  src="/images/home/hero-slide-1-center.jpg"
                  alt="Medical fluidics hardware"
                  fill
                  priority
                  sizes="34vw"
                  className="object-cover"
                />
              </div>
              <div className="relative h-full overflow-hidden">
                <Image
                  src="/images/home/hero-slide-1-right.jpg"
                  alt="Embedded AI circuit board"
                  fill
                  priority
                  sizes="34vw"
                  className="object-cover"
                />
              </div>
            </div>

            {/* Scrim for crisp centered white typography */}
            <div className="absolute inset-0 z-30 bg-gradient-to-t from-[#0B172A]/90 via-[#0B172A]/45 to-[#0B172A]/35" />
          </div>
        </div>

        {/* ==================== SLIDE 2: Facility Architecture + Diamond Collage ==================== */}
        <div
          className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
            activeSlide === 1 ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
          }`}
          aria-hidden={activeSlide !== 1}
        >
          <Image
            src="/images/home/hero-slide-2-facility.jpg"
            alt="Modern deep-tech R&D headquarters and cleanroom laboratories"
            fill
            sizes="100vw"
            className="object-cover object-center"
          />
          {/* Rich warm-navy atmospheric overlay */}
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B172A]/88 via-[#13233F]/72 to-[#0B172A]/55" />

          {/* Subtle mobile top-right geometric diamond accent */}
          <div
            aria-hidden="true"
            className="lg:hidden absolute -top-6 -right-6 w-24 h-24 rotate-45 bg-[#EA7C14]/85 border-2 border-white/50 shadow-lg pointer-events-none z-20"
          />

          {/* Right-side geometric diamond photo collage (desktop) */}
          <div className="hidden lg:block absolute right-[-60px] xl:right-[-20px] top-1/2 -translate-y-1/2 w-[430px] h-[520px] pointer-events-none z-20">
            {/* Decorative amber diamond accent */}
            <div className="absolute top-[10px] right-[120px] w-28 h-28 rotate-45 bg-[#EA7C14] shadow-xl" />
            <div className="absolute top-[30px] right-[210px] w-28 h-28 rotate-45 border-2 border-white/50" />

            {/* Primary large diamond photo */}
            <div className="absolute top-[95px] right-[45px] w-[260px] h-[260px] rotate-45 border-[5px] border-white shadow-2xl overflow-hidden bg-[#0B172A]">
              <div className="relative w-[142%] h-[142%] -top-[21%] -left-[21%] -rotate-45">
                <Image
                  src="/images/home/cap-medtech.jpg"
                  alt="Medical technology diagnostics bench"
                  fill
                  sizes="400px"
                  className="object-cover"
                />
              </div>
            </div>

            {/* Lower secondary diamond photo */}
            <div className="absolute bottom-[-10px] right-[115px] w-[190px] h-[190px] rotate-45 border-[5px] border-white shadow-2xl overflow-hidden bg-[#0B172A]">
              <div className="relative w-[142%] h-[142%] -top-[21%] -left-[21%] -rotate-45">
                <Image
                  src="/images/home/hero-slide-1-right.jpg"
                  alt="Embedded AI hardware sensor"
                  fill
                  sizes="300px"
                  className="object-cover"
                />
              </div>
            </div>
          </div>
        </div>

        {/* ==================== SLIDE 3: Minimalist Studio Hardware Showcase ==================== */}
        <div
          className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
            activeSlide === 2 ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
          }`}
          aria-hidden={activeSlide !== 2}
        >
          <Image
            src="/images/home/hero-slide-3-hardware-studio.jpg"
            alt="Precision medical valves, optical lenses, and edge-AI enclosures"
            fill
            sizes="100vw"
            className="object-cover object-center"
          />
          {/* Subtle central navy radial scrim so centered white typography pops cleanly */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(11,23,42,0.82)_0%,rgba(11,23,42,0.52)_55%,rgba(11,23,42,0.28)_100%)]" />
        </div>

        {/* ==================== SHARED FOREGROUND HERO COPY ==================== */}
        <div className="relative z-40 h-full min-h-[540px] sm:min-h-[600px] w-full max-w-7xl mx-auto px-4 sm:px-10 lg:px-12 py-12 pb-20 sm:py-16 flex flex-col items-center justify-center text-center">
          <div className="max-w-4xl space-y-4 sm:space-y-6 w-full">
            {/* Eyebrow badge */}
            <div className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-1.5 rounded-full bg-white/12 backdrop-blur-md border border-white/25 text-white font-mono text-[9px] sm:text-xs uppercase tracking-[0.12em] sm:tracking-[0.16em] font-semibold max-w-full">
              <span className="w-2 h-2 rounded-full bg-[#EA7C14] animate-pulse shrink-0" />
              <span className="truncate sm:whitespace-normal">{eyebrow}</span>
            </div>

            {/* Corporate Headline */}
            <h1 className="font-display text-[26px] xs:text-[30px] sm:text-5xl md:text-6xl lg:text-[64px] font-bold tracking-tight text-white leading-[1.12] sm:leading-[1.08] uppercase drop-shadow-md">
              <span className="block">{titleLine1}</span>
              <span className="block text-[#EA7C14] mt-1">{titleLine2}</span>
            </h1>

            {/* Description */}
            <p className="font-sans text-slate-100 text-[13px] sm:text-base md:text-lg max-w-2xl mx-auto leading-relaxed drop-shadow-sm px-1 sm:px-0">
              {description}
            </p>

            {/* Corporate CTAs: 1 full-width primary + 2 side-by-side secondary on mobile */}
            <div className="grid grid-cols-2 sm:flex sm:flex-row items-center justify-center gap-2.5 sm:gap-4 pt-2 sm:pt-3 w-full sm:w-auto max-w-md sm:max-w-none mx-auto">
              <button
                type="button"
                onClick={() => handleScrollTo("capabilities")}
                className="col-span-2 sm:col-span-1 w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#EA7C14] hover:bg-[#D96B08] text-white px-6 sm:px-7 py-3 sm:py-3.5 font-sans text-xs sm:text-sm font-semibold tracking-wide transition-all duration-200 rounded-md cursor-pointer shadow-lg"
              >
                {primaryCtaText}
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleScrollTo("store")}
                className="w-full sm:w-auto inline-flex items-center justify-center bg-[#0D9488] hover:bg-[#0F766E] text-white px-3 sm:px-7 py-3 sm:py-3.5 font-sans text-[11px] sm:text-sm font-semibold tracking-wide transition-all duration-200 rounded-md cursor-pointer shadow-lg whitespace-nowrap"
              >
                Hardware Store
              </button>
              <button
                type="button"
                onClick={() => handleScrollTo("patents")}
                className="w-full sm:w-auto inline-flex items-center justify-center border border-white/60 bg-white/10 hover:bg-white hover:text-[#0B172A] backdrop-blur-sm text-white px-3 sm:px-6 py-3 sm:py-3.5 font-sans text-[11px] sm:text-sm font-semibold tracking-wide transition-all duration-200 rounded-md cursor-pointer whitespace-nowrap"
              >
                {secondaryCtaText}
              </button>
            </div>
          </div>
        </div>

        {/* ==================== CAROUSEL CONTROLS ==================== */}
        <button
          type="button"
          onClick={prevSlide}
          aria-label="Previous hero slide"
          className="hidden sm:flex absolute left-4 lg:left-6 top-1/2 -translate-y-1/2 z-40 h-11 w-11 items-center justify-center rounded-full bg-[#0B172A]/45 hover:bg-[#EA7C14] border border-white/25 text-white backdrop-blur-sm transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={nextSlide}
          aria-label="Next hero slide"
          className="hidden sm:flex absolute right-4 lg:right-6 top-1/2 -translate-y-1/2 z-40 h-11 w-11 items-center justify-center rounded-full bg-[#0B172A]/45 hover:bg-[#EA7C14] border border-white/25 text-white backdrop-blur-sm transition-colors cursor-pointer"
        >
          <ChevronRight className="w-5 h-5" />
        </button>

        {/* Bottom Progress Indicator Pills + Compact Mobile Arrows */}
        <div className="absolute bottom-5 sm:bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3">
          <button
            type="button"
            onClick={prevSlide}
            aria-label="Previous slide"
            className="sm:hidden flex h-8 w-8 items-center justify-center rounded-full bg-[#0B172A]/55 border border-white/25 text-white backdrop-blur-sm active:bg-[#EA7C14]"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2">
            {[0, 1, 2].map((index) => (
              <button
                key={index}
                type="button"
                onClick={() => setActiveSlide(index)}
                aria-label={`Show slide ${index + 1}`}
                className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                  activeSlide === index
                    ? "w-9 sm:w-10 bg-[#EA7C14]"
                    : "w-2.5 bg-white/50 hover:bg-white/80"
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={nextSlide}
            aria-label="Next slide"
            className="sm:hidden flex h-8 w-8 items-center justify-center rounded-full bg-[#0B172A]/55 border border-white/25 text-white backdrop-blur-sm active:bg-[#EA7C14]"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  );
}
