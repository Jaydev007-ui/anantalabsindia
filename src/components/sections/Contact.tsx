"use client";

import { useEffect, useState, useRef } from "react";
import { useForm } from "react-hook-form";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Mail, Phone, MapPin, Send } from "lucide-react";

gsap.registerPlugin(ScrollTrigger);

type ContactFormData = {
  name: string;
  email: string;
  phone: string;
  organization: string;
  message: string;
};

export default function Contact() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<"idle" | "success" | "error">("idle");

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
  } = useForm<ContactFormData>();

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (prefersReducedMotion || !sectionRef.current) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        sectionRef.current,
        { y: 32, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.85,
          ease: "power2.out",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 85%",
            toggleActions: "play none none none",
          },
        }
      );
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  const onSubmit = async (data: ContactFormData) => {
    setIsSubmitting(true);
    setSubmitStatus("idle");

    const inquiryId = `AN-INQ-${Math.floor(100000 + Math.random() * 900000)}`;
    const newInquiry = {
      ...data,
      id: inquiryId,
      date: new Date().toISOString(),
      status: "Unread",
    };

    try {
      const response = await fetch("/api/inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newInquiry),
      });

      if (response.ok) {
        setSubmitStatus("success");
        reset();
      } else {
        setSubmitStatus("error");
      }
    } catch (e) {
      console.error("API submission failed", e);
      setSubmitStatus("error");
    } finally {
      setIsSubmitting(false);
      setTimeout(() => setSubmitStatus("idle"), 5000);
    }
  };

  return (
    <section
      id="contact"
      ref={sectionRef}
      className="relative py-14 sm:py-24 lg:py-28 bg-[#F4F7FA] overflow-hidden"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 w-full">
        {/* Section Eyebrow */}
        <div className="flex items-center gap-4 mb-10 sm:mb-14">
          <span className="font-mono text-xs text-[#EA7C14] font-bold tracking-widest">
            05 // PARTNER WITH US
          </span>
          <div className="h-[1px] flex-1 bg-slate-300/70" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-start">
          {/* Left Column: Corporate Headline & Icon-Backed Contact Cards */}
          <div className="lg:col-span-5 space-y-8">
            <div className="space-y-4">
              <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold text-[#0B172A] tracking-tight leading-tight">
                Let&apos;s engineer the future of{" "}
                <span className="text-[#EA7C14]">deep-tech.</span>
              </h2>
              <p className="font-sans text-slate-600 text-sm sm:text-[15px] leading-relaxed">
                Whether you want to deploy our edge visual prevention systems in your facilities, integrate clinical-grade diagnostics algorithms, or procure custom hardware — our team is ready.
              </p>
            </div>

            <div className="space-y-3.5">
              <a
                href="mailto:anantalabsindia@gmail.com"
                className="flex items-center gap-4 p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0D9488] transition-colors shadow-2xs group"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#0D9488]/10 text-[#0D9488] group-hover:bg-[#0D9488] group-hover:text-white transition-colors shrink-0">
                  <Mail className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <span className="font-mono text-[10px] text-[#EA7C14] uppercase tracking-wider font-bold block">
                    LAB ENQUIRIES
                  </span>
                  <span className="font-sans text-sm font-semibold text-[#0B172A] break-all sm:truncate block">
                    anantalabsindia@gmail.com
                  </span>
                </div>
              </a>

              <a
                href="tel:+918980741150"
                className="flex items-center gap-4 p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0D9488] transition-colors shadow-2xs group"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#0D9488]/10 text-[#0D9488] group-hover:bg-[#0D9488] group-hover:text-white transition-colors shrink-0">
                  <Phone className="h-5 w-5" />
                </div>
                <div>
                  <span className="font-mono text-[10px] text-[#EA7C14] uppercase tracking-wider font-bold block">
                    TELEMETRY RELAY
                  </span>
                  <span className="font-sans text-sm font-semibold text-[#0B172A] block">
                    +91 89807 41150
                  </span>
                </div>
              </a>

              <div className="flex items-center gap-4 p-4 rounded-xl bg-white border border-slate-200 shadow-2xs">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#0B172A]/10 text-[#0B172A] shrink-0">
                  <MapPin className="h-5 w-5" />
                </div>
                <div>
                  <span className="font-mono text-[10px] text-[#EA7C14] uppercase tracking-wider font-bold block">
                    LAB COORDINATES
                  </span>
                  <span className="font-sans text-sm font-semibold text-[#0B172A] block">
                    Vadodara, Gujarat, India
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Elevated Inquiry Form */}
          <div className="lg:col-span-7 w-full">
            <form
              onSubmit={handleSubmit(onSubmit)}
              className="border border-slate-200 bg-white p-6 sm:p-9 space-y-6 rounded-2xl shadow-lg"
            >
              <div className="border-b border-slate-100 pb-4 flex items-center justify-between gap-2">
                <h3 className="font-display text-sm uppercase tracking-widest text-[#0B172A] font-bold">
                  TRANSMIT // INQUIRY DATA
                </h3>
                <span className="font-mono text-[10px] text-[#0D9488] font-bold">
                  DIRECT R&amp;D DESK
                </span>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="name"
                      className="font-mono text-[10px] uppercase tracking-wider text-slate-600 block font-semibold"
                    >
                      Full Name / Identifier *
                    </label>
                    <input
                      id="name"
                      type="text"
                      placeholder="Dr. Rajesh Sharma"
                      className="w-full bg-slate-50 border border-slate-300 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 rounded-lg focus:bg-white focus:outline-none focus:border-[#0D9488]"
                      {...register("name", { required: true })}
                      disabled={isSubmitting}
                    />
                    {errors.name && (
                      <span className="font-mono text-[9px] text-red-500 font-bold">
                        Required field.
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="email"
                      className="font-mono text-[10px] uppercase tracking-wider text-slate-600 block font-semibold"
                    >
                      Secure Email Address *
                    </label>
                    <input
                      id="email"
                      type="email"
                      placeholder="r.sharma@hospital.org"
                      className="w-full bg-slate-50 border border-slate-300 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 rounded-lg focus:bg-white focus:outline-none focus:border-[#0D9488]"
                      {...register("email", { required: true, pattern: /^\S+@\S+$/i })}
                      disabled={isSubmitting}
                    />
                    {errors.email && (
                      <span className="font-mono text-[9px] text-red-500 font-bold">
                        Invalid email layout.
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="phone"
                      className="font-mono text-[10px] uppercase tracking-wider text-slate-600 block font-semibold"
                    >
                      Contact Node / Phone *
                    </label>
                    <input
                      id="phone"
                      type="text"
                      placeholder="+91 98765 43210"
                      className="w-full bg-slate-50 border border-slate-300 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 rounded-lg focus:bg-white focus:outline-none focus:border-[#0D9488]"
                      {...register("phone", { required: true })}
                      disabled={isSubmitting}
                    />
                    {errors.phone && (
                      <span className="font-mono text-[9px] text-red-500 font-bold">
                        Required field.
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="organization"
                      className="font-mono text-[10px] uppercase tracking-wider text-slate-600 block font-semibold"
                    >
                      Organization / Entity *
                    </label>
                    <input
                      id="organization"
                      type="text"
                      placeholder="AIIMS / Research Institute"
                      className="w-full bg-slate-50 border border-slate-300 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 rounded-lg focus:bg-white focus:outline-none focus:border-[#0D9488]"
                      {...register("organization", { required: true })}
                      disabled={isSubmitting}
                    />
                    {errors.organization && (
                      <span className="font-mono text-[9px] text-red-500 font-bold">
                        Required field.
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="message"
                    className="font-mono text-[10px] uppercase tracking-wider text-slate-600 block font-semibold"
                  >
                    Brief Description of Requirements *
                  </label>
                  <textarea
                    id="message"
                    rows={4}
                    placeholder="Describe collaboration or technology procurement scope..."
                    className="w-full bg-slate-50 border border-slate-300 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 rounded-lg focus:bg-white focus:outline-none focus:border-[#0D9488] resize-none"
                    {...register("message", { required: true })}
                    disabled={isSubmitting}
                  />
                  {errors.message && (
                    <span className="font-mono text-[9px] text-red-500 font-bold">
                      Required field.
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-4 pt-2">
                <button
                  type="submit"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#EA7C14] hover:bg-[#D96B08] text-white px-8 py-3 font-sans text-xs sm:text-sm uppercase tracking-wider transition-all duration-200 rounded-md cursor-pointer font-bold shadow-sm disabled:opacity-50"
                  disabled={isSubmitting}
                >
                  <Send className="w-4 h-4" />
                  {isSubmitting ? "TRANSMITTING..." : "TRANSMIT INQUIRY"}
                </button>

                {submitStatus === "success" && (
                  <span className="font-mono text-[10px] text-[#0D9488] font-bold">
                    ✓ TRANSMISSION RECEIVED // RECORDED TO ADMIN LOG
                  </span>
                )}
                {submitStatus === "error" && (
                  <span className="font-mono text-[10px] text-red-500 font-bold">
                    SYS_REPLY // PACKET ERROR
                  </span>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
