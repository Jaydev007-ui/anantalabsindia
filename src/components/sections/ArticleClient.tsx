"use client";

import Link from "next/link";
import { Calendar, User, Clock, ArrowLeft, ArrowRight, Tag } from "lucide-react";
import Navbar from "@/components/ui/Navbar";
import Footer from "@/components/ui/Footer";
import BackToTop from "@/components/ui/BackToTop";
import { Article } from "@/lib/articles";

interface ArticleClientProps {
  article: Article;
  relatedArticles: Article[];
}

export default function ArticleClient({ article, relatedArticles }: ArticleClientProps) {
  const isWhiteProductCutout = article.image === "/embalming_machine.jpg";

  return (
    <div className="relative min-h-screen bg-[#F4F7FA] text-[#0F172A] selection:bg-[#0D9488]/20 selection:text-[#0F172A]">
      <Navbar />

      <main className="pt-20 sm:pt-28 pb-14 sm:pb-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          {/* Back Link */}
          <div className="mb-6">
            <Link
              href="/knowledge-hub"
              className="inline-flex items-center gap-2 text-xs font-mono font-bold tracking-wider text-[#0B172A] hover:text-[#EA7C14] transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              BACK TO KNOWLEDGE HUB
            </Link>
          </div>

          {/* Crisp White Editorial Article Container */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 sm:p-10 lg:p-12">
            {/* Article Header */}
            <header className="space-y-5 text-left mb-8 pb-6 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-3">
                <span className="px-3 py-1 rounded-full border border-[#0D9488]/30 bg-[#0D9488]/10 text-[10px] font-mono font-bold tracking-wider text-[#0D9488] uppercase">
                  {article.category}
                </span>
                <span className="flex items-center gap-1 text-xs font-mono text-slate-500">
                  <Clock className="h-3.5 w-3.5" />
                  {article.readTime}
                </span>
              </div>

              <h1 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-[#0B172A] leading-tight">
                {article.title}
              </h1>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 font-mono">
                <div className="flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-[#EA7C14]" />
                  <span>{article.author}</span>
                </div>
                <span className="text-slate-300">•</span>
                <div className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[#0D9488]" />
                  <span>{article.date}</span>
                </div>
              </div>
            </header>

            {/* Featured Cover Image */}
            <div
              className={`relative aspect-video w-full rounded-xl overflow-hidden border border-slate-200 shadow-xs mb-10 ${
                isWhiteProductCutout ? "bg-white p-4" : "bg-slate-100"
              }`}
            >
              <img
                src={article.image}
                alt={article.title}
                className={`w-full h-full ${
                  isWhiteProductCutout ? "object-contain" : "object-cover"
                }`}
              />
            </div>

            {/* Article Prose Body */}
            <article
              className="font-sans text-sm sm:text-base leading-relaxed text-slate-700 space-y-5 max-w-none text-left [&_p]:text-slate-700 [&_h2]:text-[#0B172A] [&_h2]:font-display [&_h2]:font-bold [&_h3]:text-[#0B172A] [&_h3]:font-display [&_h3]:font-bold [&_strong]:text-[#0B172A]"
              dangerouslySetInnerHTML={{ __html: article.content }}
            />

            {/* Tags */}
            <div className="mt-10 pt-6 border-t border-slate-200 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <Tag className="h-3.5 w-3.5 text-[#EA7C14] mr-1" />
                {article.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-3 py-1 rounded-md bg-[#F4F7FA] border border-slate-200 text-[10px] font-mono font-semibold text-[#0B172A] uppercase tracking-wider"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Related Articles Grid */}
          {relatedArticles.length > 0 && (
            <section className="mt-14">
              <h2 className="font-display text-xs tracking-[0.22em] text-[#EA7C14] uppercase font-bold mb-6">
                RELATED ARTICLES &amp; INSIGHTS
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {relatedArticles.map((rel) => (
                  <Link
                    href={`/knowledge-hub/${rel.slug}`}
                    key={rel.slug}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between hover:border-[#EA7C14] hover:shadow-md transition-all duration-200 group shadow-xs"
                  >
                    <div className="space-y-2.5">
                      <span className="font-mono text-[9px] tracking-wider text-[#0D9488] uppercase font-bold">
                        {rel.category}
                      </span>
                      <h3 className="font-display text-sm font-bold text-[#0B172A] group-hover:text-[#EA7C14] transition-colors line-clamp-2 leading-snug">
                        {rel.title}
                      </h3>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[10px] font-mono text-slate-500">
                      <span>{rel.readTime}</span>
                      <span className="text-[#EA7C14] font-bold flex items-center gap-1">
                        READ <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>

      <Footer />
      <BackToTop />
    </div>
  );
}
