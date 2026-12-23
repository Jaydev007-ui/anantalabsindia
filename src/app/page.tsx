"use client";

import { useEffect } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

import Navbar from "@/components/ui/Navbar";
import Hero from "@/components/sections/Hero";
import Manifesto from "@/components/sections/Manifesto";
import RDProcessArc from "@/components/sections/RDProcessArc";
import Capabilities from "@/components/sections/Capabilities";
import FlagshipSystems from "@/components/sections/FlagshipSystems";
import StoreSection from "@/components/sections/StoreSection";
import Patents from "@/components/sections/Patents";
import Contact from "@/components/sections/Contact";
import Footer from "@/components/ui/Footer";

gsap.registerPlugin(ScrollTrigger);

export default function Home() {
  useEffect(() => {
    const refreshTimer = setTimeout(() => {
      ScrollTrigger.refresh();
    }, 200);

    return () => clearTimeout(refreshTimer);
  }, []);

  return (
    <div className="relative min-h-screen bg-white text-[#0F172A] selection:bg-[#0D9488]/20 selection:text-[#0F172A]">
      {/* Corporate Sticky Navbar */}
      <Navbar />

      {/* Main Corporate Deep-Tech R&D Flow (No Video) */}
      <main className="relative z-10">
        <Hero />
        <Manifesto />
        <RDProcessArc />
        <Capabilities />
        <FlagshipSystems />
        <StoreSection />
        <Patents />
        <Contact />
      </main>

      {/* Planetary Horizon Corporate Footer */}
      <Footer />
    </div>
  );
}
