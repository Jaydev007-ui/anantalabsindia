"use client";

const footerLinks = [
  { name: "Home", href: "#home" },
  { name: "Manifesto", href: "#manifesto" },
  { name: "Products", href: "/products" },
  { name: "Knowledge Hub", href: "/knowledge-hub" },
  { name: "Capabilities", href: "#capabilities" },
  { name: "Patents", href: "#patents" },
  { name: "Research Hub", href: "/research" },
  { name: "Chetak AI", href: "/chetak" },
  { name: "Contact", href: "#contact" },
];

const STARS = [
  { cx: 82, cy: 38, r: 1.1, o: 0.55 },
  { cx: 194, cy: 84, r: 0.9, o: 0.35 },
  { cx: 268, cy: 26, r: 1.3, o: 0.6 },
  { cx: 356, cy: 112, r: 0.8, o: 0.3 },
  { cx: 448, cy: 48, r: 1.1, o: 0.45 },
  { cx: 520, cy: 96, r: 0.9, o: 0.4 },
  { cx: 642, cy: 32, r: 1.2, o: 0.5 },
  { cx: 738, cy: 78, r: 0.8, o: 0.3 },
  { cx: 860, cy: 44, r: 1.4, o: 0.65 },
  { cx: 952, cy: 102, r: 0.9, o: 0.4 },
  { cx: 1084, cy: 36, r: 1.1, o: 0.5 },
  { cx: 1196, cy: 88, r: 0.8, o: 0.35 },
  { cx: 1290, cy: 52, r: 1.3, o: 0.55 },
  { cx: 1368, cy: 118, r: 1.0, o: 0.4 },
  { cx: 146, cy: 168, r: 0.9, o: 0.3 },
  { cx: 312, cy: 156, r: 1.0, o: 0.45 },
  { cx: 590, cy: 144, r: 0.8, o: 0.3 },
  { cx: 814, cy: 132, r: 1.1, o: 0.4 },
  { cx: 1028, cy: 148, r: 0.9, o: 0.35 },
  { cx: 1244, cy: 162, r: 1.0, o: 0.45 },
];

export default function Footer() {
  const currentYear = new Date().getFullYear();

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!href.startsWith("#")) return;
    e.preventDefault();
    const id = href.replace("#", "");
    const el = document.getElementById(id);
    if (el) {
      const targetPosition = window.scrollY + el.getBoundingClientRect().top - 80;
      window.scrollTo({
        top: targetPosition,
        behavior: "smooth",
      });
    } else {
      window.location.href = `/${href}`;
    }
  };

  return (
    <footer className="relative bg-[#060C19] text-slate-300 overflow-hidden">
      {/* Crisp Procedural Atmospheric Planetary Horizon Backdrop */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        {/* Deep midnight-navy sky & soft upper atmospheric sheen */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 90% 65% at 50% 108%, rgba(13, 148, 136, 0.28) 0%, rgba(14, 116, 144, 0.22) 28%, rgba(15, 29, 58, 0.65) 55%, #060C19 82%)",
          }}
        />

        {/* Subtle Starfield & Curved Earth Limb SVG */}
        <svg
          viewBox="0 0 1440 420"
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-0 w-full h-full"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <radialGradient id="planetBody" cx="50%" cy="18%" r="75%">
              <stop offset="0%" stopColor="#1E3A5F" stopOpacity="0.95" />
              <stop offset="32%" stopColor="#0E1E38" stopOpacity="0.98" />
              <stop offset="100%" stopColor="#050A14" stopOpacity="1" />
            </radialGradient>
            <linearGradient id="atmosphereRim" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#0D9488" stopOpacity="0" />
              <stop offset="22%" stopColor="#0D9488" stopOpacity="0.55" />
              <stop offset="50%" stopColor="#E0F2FE" stopOpacity="0.92" />
              <stop offset="78%" stopColor="#38BDF8" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#0D9488" stopOpacity="0" />
            </linearGradient>
            <filter id="rimGlow" x="-10%" y="-40%" width="120%" height="180%">
              <feGaussianBlur stdDeviation="10" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle multi-opacity stars */}
          {STARS.map((s, idx) => (
            <circle key={idx} cx={s.cx} cy={s.cy} r={s.r} fill="#FFFFFF" opacity={s.o} />
          ))}

          {/* Outer atmospheric halo */}
          <path
            d="M -120 430 Q 720 110 1560 430"
            stroke="#38BDF8"
            strokeWidth="18"
            strokeOpacity="0.22"
            filter="url(#rimGlow)"
          />

          {/* Curved dark planetary body */}
          <path
            d="M -160 460 Q 720 115 1600 460 L 1600 500 L -160 500 Z"
            fill="url(#planetBody)"
          />

          {/* Sharp glowing horizon limb */}
          <path
            d="M -120 432 Q 720 112 1560 432"
            stroke="url(#atmosphereRim)"
            strokeWidth="2.5"
          />

          {/* Subtle orbital latitude arc inside planet shadow */}
          <path
            d="M 80 445 Q 720 190 1360 445"
            stroke="#38BDF8"
            strokeWidth="0.75"
            strokeOpacity="0.16"
            strokeDasharray="6 8"
          />
        </svg>

        {/* Bottom depth scrim for footer text legibility */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#060C19]/40 via-transparent to-[#040812]/80" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-12 sm:pt-20 pb-8 sm:pb-10">
        {/* Centered Corporate Brand Stack */}
        <div className="flex flex-col items-center text-center space-y-5 sm:space-y-6 pb-10 sm:pb-12">
          {/* White Corporate Logo Plaque */}
          <a
            href="#home"
            onClick={(e) => handleLinkClick(e, "#home")}
            className="inline-flex items-center gap-3 bg-white px-6 py-3.5 rounded-lg shadow-2xl border border-white/80 hover:scale-[1.02] transition-transform"
          >
            <div className="h-10 w-10 rounded-md overflow-hidden border border-slate-200 shrink-0">
              <img
                src="/logo.jpg?v=2"
                alt="Ananta Labs India"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="flex flex-col text-left">
              <span className="font-display text-base font-bold tracking-[0.08em] text-[#EA7C14] leading-none">
                ANANTA LABS
              </span>
              <span className="text-[10px] font-sans font-semibold tracking-[0.16em] text-[#0B172A] uppercase leading-none mt-1">
                INDIA · DEEP-TECH R&amp;D
              </span>
            </div>
          </a>

          {/* Mission Statement */}
          <p className="max-w-2xl font-sans text-sm sm:text-base text-slate-200/90 leading-relaxed">
            Ananta Labs India is a founder-led deep-tech R&amp;D lab based in Vadodara, Gujarat, India, developing intelligence for real-world systems across AI, computer vision, medical technology, and manufacturing.
          </p>

          {/* Horizontal Row of Frosted Nav Pills */}
          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center justify-center gap-2 sm:gap-2.5 pt-2"
          >
            {footerLinks.map((link) => (
              <a
                key={link.name}
                href={link.href}
                onClick={(e) => handleLinkClick(e, link.href)}
                className="bg-white/10 hover:bg-[#EA7C14] backdrop-blur-sm border border-white/10 hover:border-[#EA7C14] text-white font-sans text-[11px] sm:text-xs font-medium px-3 sm:px-4 py-1.5 sm:py-2 rounded-sm transition-colors duration-200"
              >
                {link.name}
              </a>
            ))}
          </nav>
        </div>

        {/* Bottom Utility & Legal Bar */}
        <div className="border-t border-white/15 pt-6 flex flex-col md:flex-row items-center justify-between gap-4 text-xs">
          {/* Left: Copyright & Legal Links */}
          <div className="font-sans text-slate-300/90 text-center md:text-left flex flex-wrap items-center justify-center md:justify-start gap-x-3 gap-y-1">
            <span>© {currentYear} Ananta Labs India. All Rights Reserved. Deep-Tech R&amp;D.</span>
            <span className="hidden sm:inline text-white/25">|</span>
            <a href="/privacy" className="hover:text-[#EA7C14] transition-colors">
              Privacy Policy
            </a>
            <span className="text-white/25">·</span>
            <a href="/terms" className="hover:text-[#EA7C14] transition-colors">
              Terms of Service
            </a>
          </div>

          {/* Center: UNIFY Engine Active */}
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 text-emerald-300 text-[10px] font-mono font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>UNIFY Engine Active</span>
          </div>

          {/* Right: Discreet Admin & Coordinates */}
          <div className="font-mono text-[10px] text-slate-300/80 flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 text-center md:text-right">
            <a
              href="/admin"
              className="hover:text-[#EA7C14] transition-colors cursor-pointer"
              title="Administrative Access"
            >
              LOC // VADODARA, GUJARAT, INDIA
            </a>
            <span className="hidden sm:inline text-white/25">/</span>
            <span className="text-[#EA7C14]">LAT: 22.3072° N // LON: 73.1812° E</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
