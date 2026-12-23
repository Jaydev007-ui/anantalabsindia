"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Search, Calendar, User, Clock, ArrowRight } from "lucide-react";
import Navbar from "@/components/ui/Navbar";
import PageHeroBanner from "@/components/ui/PageHeroBanner";
import Footer from "@/components/ui/Footer";
import BackToTop from "@/components/ui/BackToTop";
import { articles } from "@/lib/articles";

const categories = [
  "All",
  "Artificial Intelligence",
  "Machine Learning",
  "Computer Vision",
  "Healthcare Technology",
  "Engineering",
  "Electronics",
  "Embedded Systems",
  "Robotics",
  "Research",
  "Innovation",
  "Product Development",
];

export default function KnowledgeHub() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");

  const featuredArticle = articles[0];

  const filteredArticles = articles.filter((article) => {
    const matchesSearch =
      article.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      article.summary.toLowerCase().includes(searchQuery.toLowerCase()) ||
      article.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      article.tags.some((tag) =>
        tag.toLowerCase().includes(searchQuery.toLowerCase())
      );

    const matchesCategory =
      selectedCategory === "All" ||
      article.category.toLowerCase() === selectedCategory.toLowerCase();

    return matchesSearch && matchesCategory;
  });

  return (
    <div className="relative min-h-screen bg-[#F4F7FA] text-[#0F172A] selection:bg-[#0D9488]/20 selection:text-[#0F172A]">
      <Navbar />

      <main>
        <PageHeroBanner
          eyebrow="Ananta Knowledge Hub"
          title="Research, Ideas &"
          highlight="Engineering Insights"
          subtitle="Exploring deep-tech paradigms, automated clinical fluidics development, computer vision tracking algorithms, and low-latency mechatronics prototyping."
          imageSrc="/images/home/hero-slide-2-facility.jpg"
          imageAlt="Ananta Labs India research headquarters and engineering facilities"
          breadcrumbs={[
            { label: "Home", href: "/" },
            { label: "Knowledge Hub" },
          ]}
        />

        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 sm:py-20">
          {/* Featured Publication */}
          {selectedCategory === "All" && searchQuery === "" && featuredArticle && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="mb-14"
            >
              <span className="inline-block font-mono text-[11px] tracking-[0.2em] text-[#EA7C14] uppercase font-bold mb-4">
                FEATURED PUBLICATION
              </span>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm hover:shadow-lg hover:border-[#EA7C14]/50 transition-all duration-300 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 p-5 sm:p-8 group">
                <div className="lg:col-span-6 relative aspect-video lg:aspect-auto min-h-[250px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <img
                    src={featuredArticle.image}
                    alt={featuredArticle.title}
                    className={`w-full h-full group-hover:scale-105 transition-transform duration-500 ${
                      featuredArticle.image === "/embalming_machine.jpg"
                        ? "object-contain bg-white p-4"
                        : "object-cover"
                    }`}
                  />
                </div>

                <div className="lg:col-span-6 flex flex-col justify-between py-1">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="px-3 py-1 rounded-full border border-[#0D9488]/30 bg-[#0D9488]/10 text-[10px] font-mono font-bold tracking-wider text-[#0D9488] uppercase">
                        {featuredArticle.category}
                      </span>
                      <span className="flex items-center gap-1 text-xs font-mono text-slate-500">
                        <Clock className="h-3.5 w-3.5" />
                        {featuredArticle.readTime}
                      </span>
                    </div>

                    <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B172A] group-hover:text-[#EA7C14] transition-colors leading-tight">
                      {featuredArticle.title}
                    </h2>

                    <p className="font-sans text-sm sm:text-[15px] text-slate-600 leading-relaxed">
                      {featuredArticle.summary}
                    </p>
                  </div>

                  <div className="mt-8 pt-5 border-t border-slate-100 flex flex-wrap gap-4 items-center justify-between">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
                      <User className="h-3.5 w-3.5 text-slate-400" />
                      <span>{featuredArticle.author}</span>
                      <span className="text-slate-300">•</span>
                      <Calendar className="h-3.5 w-3.5 text-slate-400" />
                      <span>{featuredArticle.date}</span>
                    </div>

                    <Link
                      href={`/knowledge-hub/${featuredArticle.slug}`}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md bg-[#EA7C14] hover:bg-[#D96B08] px-6 py-2.5 font-sans text-xs font-semibold uppercase tracking-wider text-white transition-all active:scale-95 cursor-pointer shadow-sm"
                    >
                      Read Article
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* Search & Category Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs mb-10 flex flex-col lg:flex-row gap-4 items-stretch lg:items-center justify-between">
            <div className="relative w-full lg:max-w-md">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                <Search className="h-4 w-4 text-slate-400" />
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search articles, keywords, or topics..."
                className="block w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-300 rounded-lg font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488] transition-all"
              />
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
              <span className="text-[10px] font-mono font-bold uppercase text-slate-500 shrink-0 mr-1">
                Filter:
              </span>
              <div className="flex gap-2 shrink-0">
                {categories.slice(0, 5).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3.5 py-2 rounded-md border text-[11px] font-sans font-semibold transition-all cursor-pointer ${
                      selectedCategory === cat
                        ? "border-[#EA7C14] bg-[#EA7C14] text-white shadow-2xs"
                        : "border-slate-200 bg-slate-50 text-[#0B172A] hover:border-[#0D9488] hover:text-[#0D9488]"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="px-3 py-2 rounded-md border border-slate-300 bg-white text-[11px] font-sans font-semibold text-[#0B172A] cursor-pointer focus:outline-none focus:border-[#0D9488]"
                  aria-label="More categories"
                >
                  <option value="All">More Categories...</option>
                  {categories.slice(5).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Articles Grid */}
          {filteredArticles.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
              {filteredArticles.map((article, idx) => (
                <motion.div
                  key={article.slug}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-40px" }}
                  transition={{ duration: 0.45, delay: Math.min(idx * 0.05, 0.25) }}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between hover:border-[#EA7C14]/60 hover:shadow-lg transition-all duration-300 group shadow-xs"
                >
                  <div>
                    {/* 16:9 Editorial Cover */}
                    <div className="relative aspect-video w-full overflow-hidden border-b border-slate-100 bg-slate-100">
                      <img
                        src={article.image}
                        alt={article.title}
                        className={`w-full h-full group-hover:scale-105 transition-transform duration-500 ${
                          article.image === "/embalming_machine.jpg"
                            ? "object-contain bg-white p-3"
                            : "object-cover"
                        }`}
                      />
                    </div>

                    {/* Card Body */}
                    <div className="p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#0D9488]">
                          {article.category}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 flex items-center gap-1 shrink-0">
                          <Clock className="h-3 w-3" />
                          {article.readTime}
                        </span>
                      </div>

                      <h3 className="font-display text-lg font-bold text-[#0B172A] group-hover:text-[#EA7C14] transition-colors line-clamp-2 leading-snug">
                        {article.title}
                      </h3>

                      <p className="font-sans text-xs sm:text-[13px] text-slate-600 leading-relaxed line-clamp-3">
                        {article.summary}
                      </p>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="px-6 pb-5 pt-4 border-t border-slate-100 flex items-center justify-between">
                    <span className="font-mono text-[10px] text-slate-500 uppercase tracking-wider">
                      {article.date}
                    </span>

                    <Link
                      href={`/knowledge-hub/${article.slug}`}
                      className="text-xs font-bold text-[#EA7C14] hover:text-[#D96B08] transition-colors flex items-center gap-1 uppercase tracking-wider font-sans cursor-pointer"
                    >
                      Read
                      <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </Link>
                  </div>
                </motion.div>
              ))}
            </div>
          ) : (
            <div className="text-center py-20 border border-dashed border-slate-300 rounded-2xl bg-white">
              <p className="font-sans text-slate-600 text-sm">
                No articles found matching your criteria. Try adjusting your filters or search keywords.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedCategory("All");
                }}
                className="mt-4 px-5 py-2.5 rounded-md bg-[#0B172A] text-xs font-semibold text-white hover:bg-[#13233F] transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          )}
        </div>
      </main>

      <Footer />
      <BackToTop />
    </div>
  );
}
