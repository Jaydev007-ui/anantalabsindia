"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { Menu, X, Phone } from "lucide-react";

const navItems = [
  { name: "Home", href: "#home" },
  { name: "Manifesto", href: "#manifesto" },
  { name: "Store", href: "#store" },
  { name: "Capabilities", href: "#capabilities" },
  { name: "Patents", href: "#patents" },
  { name: "Research Hub", href: "/research" },
  { name: "Chetak AI", href: "/chetak" },
  { name: "Contact", href: "#contact" },
];

export default function Navbar() {
  const pathname = usePathname();
  const isHomePage = pathname === "/";
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState(isHomePage ? "home" : "");
  const [loggedInUser, setLoggedInUser] = useState<{ name: string; email: string; avatar?: string | null } | null>(null);

  useEffect(() => {
    let mounted = true;
    const syncAuth = async () => {
      try {
        const res = await fetch("/api/chetak/auth/me", {
          cache: "no-store",
          credentials: "include",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!mounted) return;
        if (data?.authenticated && data?.user) {
          setLoggedInUser({
            name: String(data.user.name || data.user.email || "User"),
            email: String(data.user.email || ""),
            avatar: data.user.avatar || null,
          });
        } else {
          setLoggedInUser(null);
        }
      } catch {
        // ignore transient network error
      }
    };

    syncAuth();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") syncAuth();
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "chetak_auth_sync") syncAuth();
    };
    window.addEventListener("pageshow", syncAuth);
    window.addEventListener("storage", handleStorage);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      mounted = false;
      window.removeEventListener("pageshow", syncAuth);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!isHomePage) {
      setActiveSection("");
    } else {
      setActiveSection("home");
    }

    const handleScroll = () => {
      setIsScrolled(window.scrollY > 30);

      if (!isHomePage) return;

      const anchorItems = navItems.filter((item) => item.href.startsWith("#"));
      const sections = anchorItems.map((item) => {
        const id = item.href.replace("#", "");
        return document.getElementById(id);
      });

      const scrollPosition = window.scrollY + 140;

      for (let i = sections.length - 1; i >= 0; i--) {
        const section = sections[i];
        if (section) {
          const sectionTop = section.getBoundingClientRect().top + window.scrollY;
          if (sectionTop <= scrollPosition) {
            setActiveSection(anchorItems[i].href.replace("#", ""));
            break;
          }
        }
      }
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [isHomePage]);

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    setMobileMenuOpen(false);

    if (!href.startsWith("#")) {
      return;
    }

    e.preventDefault();
    const targetId = href.replace("#", "");
    const targetElement = isHomePage ? document.getElementById(targetId) : null;

    if (targetElement) {
      const targetPosition = targetElement.getBoundingClientRect().top + window.scrollY - 80;
      window.scrollTo({
        top: targetPosition,
        behavior: "smooth",
      });
      window.history.pushState(null, "", href);
    } else {
      window.location.href = `/${href}`;
    }
  };

  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileMenuOpen]);

  return (
    <>
      <header
        className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 border-b ${
          isScrolled
            ? "bg-white/95 backdrop-blur-md border-slate-200/90 py-2.5 shadow-sm"
            : "bg-white border-slate-200/70 py-2.5 sm:py-3"
        }`}
      >
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3">
            {/* Brand Lockup */}
            <a
              href="#home"
              onClick={(e) => handleNavClick(e, "#home")}
              className="group flex items-center gap-2.5 sm:gap-3 cursor-pointer shrink-0"
            >
              <div className="relative flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center border border-slate-200 bg-white overflow-hidden transition-all group-hover:border-[#EA7C14] rounded-lg shadow-2xs shrink-0">
                <img
                  src="/logo.jpg?v=2"
                  alt="Ananta Labs India Logo"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex flex-col">
                <span className="font-display text-sm sm:text-base tracking-[0.06em] font-bold text-[#EA7C14] leading-none">
                  ANANTA LABS
                </span>
                <span className="text-[9px] sm:text-[10px] tracking-[0.14em] text-[#0B172A] font-sans font-semibold uppercase leading-none mt-1">
                  INDIA · DEEP-TECH R&amp;D
                </span>
              </div>
            </a>

            {/* Desktop Nav Items */}
            <nav className="hidden lg:flex items-center gap-4 xl:gap-6">
              {navItems
                .filter((i) => i.name !== "Admin Panel")
                .map((item) => {
                  const id = item.href.replace("#", "");
                  const isActive = item.href.startsWith("#") && activeSection === id;
                  return (
                    <a
                      key={item.name}
                      href={item.href}
                      onClick={(e) => handleNavClick(e, item.href)}
                      className={`nav-link-underline font-sans text-[11px] xl:text-xs uppercase tracking-[0.08em] transition-colors pb-1 cursor-pointer font-semibold whitespace-nowrap ${
                        isActive
                          ? "text-[#EA7C14] is-active"
                          : "text-[#0B172A] hover:text-[#EA7C14]"
                      }`}
                    >
                      {item.name}
                    </a>
                  );
                })}
            </nav>

            {/* Desktop & Tablet Header Actions */}
            <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
              {/* Direct Corporate Phone Pill */}
              <a
                href="tel:+918980741150"
                className="hidden 2xl:flex items-center gap-2.5 text-[#0B172A] hover:text-[#EA7C14] transition-colors pr-1"
                aria-label="Call Ananta Labs India"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 border border-slate-200 text-[#0B172A]">
                  <Phone className="h-4 w-4" />
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                    Lab Desk
                  </span>
                  <span className="text-xs font-bold tracking-tight">
                    +91 89807 41150
                  </span>
                </span>
              </a>

              {loggedInUser && (
                <a
                  href="/chetak"
                  className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-mono text-[10px] sm:text-xs transition-all shadow-2xs whitespace-nowrap"
                  title={`Logged in as ${loggedInUser.email} — Open Chetak AI`}
                >
                  {loggedInUser.avatar ? (
                    <img
                      src={loggedInUser.avatar}
                      alt={loggedInUser.name}
                      className="h-5 w-5 rounded-full object-cover border border-emerald-300 shrink-0"
                    />
                  ) : (
                    <span className="h-5 w-5 rounded-full bg-emerald-600 text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                      {loggedInUser.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="max-w-[90px] truncate font-semibold">{loggedInUser.name}</span>
                </a>
              )}

              {/* Corporate CTA Button */}
              <a
                href="#contact"
                onClick={(e) => handleNavClick(e, "#contact")}
                className="hidden md:inline-flex items-center justify-center bg-[#EA7C14] hover:bg-[#D96B08] text-white px-4 xl:px-5 py-2.5 font-sans text-xs font-semibold tracking-wide transition-all rounded-md cursor-pointer shadow-xs whitespace-nowrap"
              >
                Partner With Us
              </a>

              {/* Mobile & Tablet Drawer Hamburger Button */}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden flex h-10 w-10 items-center justify-center border border-slate-200 bg-white text-[#0B172A] hover:border-[#EA7C14] hover:text-[#EA7C14] rounded-md focus:outline-none cursor-pointer shadow-2xs shrink-0"
                aria-label="Open Navigation Menu"
              >
                <Menu className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Full-Screen Mobile & Tablet Drawer Menu */}
      <div
        className={`fixed inset-0 z-[100] lg:hidden bg-[#0B172A]/50 backdrop-blur-xs transition-opacity duration-300 ${
          mobileMenuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        onClick={() => setMobileMenuOpen(false)}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`fixed inset-y-0 right-0 w-full max-w-sm sm:max-w-md bg-white shadow-2xl flex flex-col h-[100dvh] transition-transform duration-300 ease-out ${
            mobileMenuOpen ? "translate-x-0" : "translate-x-full"
          }`}
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-white shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                <img src="/logo.jpg?v=2" alt="Ananta Labs India" className="h-full w-full object-cover" />
              </div>
              <div className="flex flex-col">
                <span className="font-display text-sm tracking-[0.06em] font-bold text-[#EA7C14] leading-none">
                  ANANTA LABS
                </span>
                <span className="text-[9px] tracking-[0.14em] text-[#0B172A] font-sans uppercase font-semibold leading-none mt-1">
                  INDIA · DEEP-TECH R&amp;D
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="flex h-10 w-10 items-center justify-center rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#0B172A] transition-colors cursor-pointer shrink-0"
              aria-label="Close menu"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Scrollable Navigation List */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-1.5 overscroll-contain">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-bold px-3 py-1 mb-1">
              Navigation Index
            </div>

            {navItems.map((item) => {
              const id = item.href.replace("#", "");
              const isActive = item.href.startsWith("#") && activeSection === id;
              const isResearch = item.name === "Research Hub";

              return (
                <a
                  key={item.name}
                  href={item.href}
                  onClick={(e) => handleNavClick(e, item.href)}
                  className={`flex items-center justify-between px-3.5 py-3 rounded-lg font-sans text-xs uppercase tracking-wider transition-colors cursor-pointer border ${
                    isActive
                      ? "bg-[#EA7C14]/10 border-[#EA7C14]/30 text-[#EA7C14] font-bold"
                      : "bg-transparent border-transparent text-[#0B172A] hover:bg-slate-50 hover:border-slate-200 font-semibold"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {isResearch && <span className="h-2 w-2 rounded-full bg-[#0D9488]" />}
                    <span>{item.name}</span>
                  </div>

                  {isActive ? (
                    <span className="h-2 w-2 rounded-full bg-[#EA7C14]" />
                  ) : (
                    <span className="text-slate-300 font-mono text-xs">→</span>
                  )}
                </a>
              );
            })}

            {/* Extra Mobile Quick Links */}
            <div className="pt-3 mt-2 border-t border-slate-100 space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-bold px-3 py-1">
                Resources
              </div>
              <a
                href="/products"
                onClick={(e) => handleNavClick(e, "/products")}
                className="flex items-center justify-between px-3.5 py-2.5 rounded-lg font-sans text-xs uppercase tracking-wider transition-colors cursor-pointer text-[#0B172A] hover:bg-slate-50 font-semibold"
              >
                <span>Products</span>
                <span className="text-slate-300 font-mono text-xs">→</span>
              </a>
              <a
                href="/knowledge-hub"
                onClick={(e) => handleNavClick(e, "/knowledge-hub")}
                className="flex items-center justify-between px-3.5 py-2.5 rounded-lg font-sans text-xs uppercase tracking-wider transition-colors cursor-pointer text-[#0B172A] hover:bg-slate-50 font-semibold"
              >
                <span>Knowledge Hub</span>
                <span className="text-slate-300 font-mono text-xs">→</span>
              </a>
            </div>

            {/* Quick Action Buttons & Footer Info */}
            <div className="pt-5 pb-8 space-y-3 border-t border-slate-100 mt-4">
              {loggedInUser && (
                <a
                  href="/chetak"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {loggedInUser.avatar ? (
                      <img
                        src={loggedInUser.avatar}
                        alt={loggedInUser.name}
                        className="h-7 w-7 rounded-full object-cover border border-emerald-300 shrink-0"
                      />
                    ) : (
                      <span className="h-7 w-7 rounded-full bg-emerald-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
                        {loggedInUser.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{loggedInUser.name}</div>
                      <div className="text-[10px] font-mono text-emerald-700 truncate">Signed in • Open Chetak AI</div>
                    </div>
                  </div>
                  <span className="text-emerald-600 font-mono text-xs shrink-0">→</span>
                </a>
              )}
              <a
                href="#contact"
                onClick={(e) => handleNavClick(e, "#contact")}
                className="flex items-center justify-center bg-[#EA7C14] hover:bg-[#D96B08] py-3 font-sans text-xs uppercase tracking-wider text-white font-bold rounded-md transition-all shadow-sm"
              >
                Partner With Us
              </a>

              <a
                href="tel:+918980741150"
                className="flex items-center justify-center gap-2 border border-slate-200 bg-slate-50 py-2.5 font-mono text-xs text-[#0B172A] font-semibold rounded-md hover:border-[#0D9488] hover:text-[#0D9488] transition-colors"
              >
                <Phone className="h-3.5 w-3.5" />
                +91 89807 41150
              </a>

              <div className="pt-3 text-center font-mono text-[10px] text-slate-500 space-y-1">
                <div>anantalabsindia@gmail.com</div>
                <div>Vadodara, Gujarat, India</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
