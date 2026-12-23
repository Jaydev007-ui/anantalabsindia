"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface PageHeroBannerProps {
  eyebrow: string;
  title: string;
  highlight?: string;
  subtitle?: string;
  imageSrc: string;
  imageAlt: string;
  breadcrumbs: BreadcrumbItem[];
  rightSlot?: React.ReactNode;
}

export default function PageHeroBanner({
  eyebrow,
  title,
  highlight,
  subtitle,
  imageSrc,
  imageAlt,
  breadcrumbs,
  rightSlot,
}: PageHeroBannerProps) {
  return (
    <section className="relative pt-[64px] sm:pt-[68px] bg-[#0B172A] overflow-hidden">
      <div className="relative min-h-[240px] sm:min-h-[280px] flex items-center py-12 sm:py-16">
        {/* Background Photograph */}
        <Image
          src={imageSrc}
          alt={imageAlt}
          fill
          priority
          sizes="100vw"
          className="object-cover object-center"
        />

        {/* Deep-Navy Corporate Gradient Scrim */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0B172A]/92 via-[#0B172A]/80 to-[#0B172A]/68"
        />

        {/* Subtle Bottom Accent Hairline */}
        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#EA7C14] via-[#0D9488] to-[#0B172A]"
        />

        <div className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div className="space-y-4 max-w-3xl">
              {/* Breadcrumb Trail */}
              <nav
                aria-label="Breadcrumb"
                className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-300/85 print:hidden"
              >
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <span key={`${crumb.label}-${idx}`} className="inline-flex items-center gap-1.5">
                      {idx > 0 && <ChevronRight className="h-3 w-3 text-slate-400" />}
                      {crumb.href && !isLast ? (
                        <Link
                          href={crumb.href}
                          className="hover:text-[#EA7C14] transition-colors"
                        >
                          {crumb.label}
                        </Link>
                      ) : (
                        <span className={isLast ? "text-white font-semibold" : ""}>
                          {crumb.label}
                        </span>
                      )}
                    </span>
                  );
                })}
              </nav>

              {/* Amber Eyebrow Pill */}
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EA7C14]/20 border border-[#EA7C14]/40 text-[#EA7C14] font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.16em] font-bold">
                <span className="h-1.5 w-1.5 rounded-full bg-[#EA7C14]" />
                <span>{eyebrow}</span>
              </div>

              {/* Two-Tone Corporate Display Heading */}
              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.1]">
                {title}
                {highlight ? (
                  <>
                    {" "}
                    <span className="text-[#EA7C14]">{highlight}</span>
                  </>
                ) : null}
              </h1>

              {/* Subtitle */}
              {subtitle && (
                <p className="font-sans text-sm sm:text-base text-slate-200/90 leading-relaxed max-w-2xl">
                  {subtitle}
                </p>
              )}
            </div>

            {rightSlot && (
              <div className="shrink-0 flex items-center gap-3">
                {rightSlot}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
