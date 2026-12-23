"use client";

import Navbar from "@/components/ui/Navbar";
import PageHeroBanner from "@/components/ui/PageHeroBanner";
import Products from "@/components/sections/Products";
import Footer from "@/components/ui/Footer";
import BackToTop from "@/components/ui/BackToTop";

export default function ProductsPage() {
  return (
    <div className="relative min-h-screen bg-white text-[#0F172A] selection:bg-[#0D9488]/20 selection:text-[#0F172A]">
      <Navbar />

      <main>
        <PageHeroBanner
          eyebrow="Commercial Medical & R&D Hardware"
          title="Flagship"
          highlight="Products"
          subtitle="Laboratory-grade fluidics preservation and precision engineering systems built in Vadodara, India."
          imageSrc="/images/home/hero-slide-3-hardware-studio.jpg"
          imageAlt="Precision medical valves, optical lenses, and edge-AI enclosures"
          breadcrumbs={[{ label: "Home", href: "/" }, { label: "Products" }]}
        />
        <Products />
      </main>

      <Footer />
      <BackToTop />
    </div>
  );
}
