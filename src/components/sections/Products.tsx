"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { motion, AnimatePresence } from "framer-motion";
import {
  CheckCircle2,
  ShieldCheck,
  Cpu,
  BatteryCharging,
  Thermometer,
  Sliders,
  Activity,
  Settings,
  X,
  ShoppingCart,
  ArrowRight,
} from "lucide-react";

type OrderFormData = {
  customerName: string;
  email: string;
  phone: string;
  organization: string;
  address: string;
  capacity: "10L" | "15L";
  quantity: number;
  comments?: string;
};

const productFeatures = [
  {
    icon: Cpu,
    title: "Compact Size",
    desc: "Designed for a small footprint in laboratories, clinical research desks, and easy transport portability.",
  },
  {
    icon: BatteryCharging,
    title: "Dual Power Mode",
    desc: "Supports standard AC mains power and seamless DC battery backup for operations during power fluctuations.",
  },
  {
    icon: Thermometer,
    title: "Tank Capacity: 10-15 L",
    desc: "High-capacity fluid reservoir engineered for continuous preservation operations without reloading.",
  },
  {
    icon: Sliders,
    title: "Precise Regulated Control",
    desc: "Empirical control feedback loops adjusting pump pressure and fluid volume flow with high accuracy.",
  },
  {
    icon: Activity,
    title: "Smooth Flow",
    desc: "Vibration-damped pump assembly delivering laminar fluid flow without vascular or cell micro-shocks.",
  },
  {
    icon: Settings,
    title: "Easy to Operate",
    desc: "One-touch dashboard buttons for inject, rinse, and standby modes with quick physical adjustments.",
  },
];

export default function Products() {
  const [isOrdering, setIsOrdering] = useState(false);
  const [orderConfirmed, setOrderConfirmed] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<OrderFormData>({
    defaultValues: {
      capacity: "10L",
      quantity: 1,
    },
  });

  const selectedCapacity = watch("capacity", "10L");
  const quantity = Number(watch("quantity", 1) || 1);
  const unitPrice = selectedCapacity === "15L" ? 27000 : 25000;
  const totalPrice = unitPrice * quantity;

  const onPlaceOrder = async (data: OrderFormData) => {
    const calcUnitPrice = data.capacity === "15L" ? 27000 : 25000;
    const calcTotalPrice = calcUnitPrice * Number(data.quantity || 1);

    const orderId = `AN-ORD-${Math.floor(100000 + Math.random() * 900000)}`;
    const newOrder = {
      ...data,
      id: orderId,
      date: new Date().toISOString(),
      status: "Pending",
      unitPrice: calcUnitPrice,
      totalPrice: calcTotalPrice,
    };

    try {
      await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newOrder),
      });
    } catch (e) {
      console.error("API write failed", e);
    }

    setOrderConfirmed(orderId);
    reset();
  };

  return (
    <div id="products" className="w-full">
      {/* ==================== SHOWCASE BAND ==================== */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Section Header */}
          <div className="text-center space-y-4 max-w-3xl mx-auto mb-14">
            <span className="inline-block font-mono text-xs uppercase tracking-[0.18em] text-[#0D9488] font-bold">
              FLAGSHIP PRODUCT
            </span>
            <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-[#0B172A]">
              Embalming <span className="text-[#EA7C14]">Machine</span>
            </h2>
            <div className="flex flex-wrap justify-center items-center gap-2.5 pt-1">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-[#0D9488]/30 bg-[#0D9488]/10 text-xs font-bold tracking-wide text-[#0D9488] uppercase">
                <ShieldCheck className="h-3.5 w-3.5" />
                Ananta Preserv-1 Fluidics Platform
              </div>
              <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#EA7C14]/30 bg-[#EA7C14]/10 text-[10px] font-mono font-bold tracking-widest text-[#EA7C14] uppercase">
                <span className="h-1.5 w-1.5 rounded-full bg-[#EA7C14] animate-pulse" />
                Launching Soon
              </div>
            </div>
          </div>

          {/* 2-Column Product Showcase */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center max-w-6xl mx-auto">
            {/* Left Column: Elevated White Studio Frame */}
            <div className="lg:col-span-6 flex flex-col items-center">
              <div className="relative w-full max-w-[300px] sm:max-w-[440px] aspect-square rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-md flex items-center justify-center overflow-hidden">
                <img
                  src="/embalming_machine.jpg"
                  alt="Ananta Preserv-1 Embalming Machine Chassis"
                  className="w-full h-full object-contain"
                />
              </div>
            </div>

            {/* Right Column: Specs & CTAs */}
            <div className="lg:col-span-6 space-y-7 text-left">
              <div className="space-y-4">
                <span className="font-mono text-xs uppercase tracking-[0.18em] text-[#EA7C14] font-bold block">
                  SYSTEM SPECIFICATIONS
                </span>
                <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#0B172A] leading-snug">
                  Precision Mortuary Infusion Engineering
                </h3>
                <p className="font-sans text-slate-600 leading-relaxed text-sm sm:text-[15px]">
                  The Ananta Preserv-1 is a computerized, automated fluidics platform designed for clinical and mortuary preservation.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs font-sans text-slate-600">
                  <div className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-4 space-y-1">
                    <strong className="text-[#0B172A] block font-semibold">
                      Technology &amp; Operation
                    </strong>
                    <p className="leading-relaxed">
                      Employs high-precision fluidic pumps and real-time electronic pressure sensors regulated by dynamic feedback loops to prevent tissue distortion.
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-4 space-y-1">
                    <strong className="text-[#0B172A] block font-semibold">
                      Problem Solved
                    </strong>
                    <p className="leading-relaxed">
                      Replaces traditional manual or gravity-based methods that lead to vascular rupture, swelling, and inconsistent preservation.
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-4 space-y-1">
                    <strong className="text-[#0B172A] block font-semibold">
                      Development Stage
                    </strong>
                    <p className="leading-relaxed">
                      Functional system prototype undergoing operational validation.
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-4 space-y-1">
                    <strong className="text-[#0B172A] block font-semibold">
                      Applications
                    </strong>
                    <p className="leading-relaxed">
                      Anatomical departments, medical research laboratories, and hospital mortuaries.
                    </p>
                  </div>
                </div>
              </div>

              {/* Dual Corporate CTAs */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row flex-wrap gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => setIsOrdering(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md bg-[#EA7C14] hover:bg-[#D96B08] px-7 py-3.5 font-sans text-xs sm:text-sm font-semibold tracking-wide text-white transition-all active:scale-95 cursor-pointer shadow-sm"
                >
                  <ShoppingCart className="h-4 w-4" />
                  Order / Requisition
                </button>
                <a
                  href="/#contact"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white hover:border-[#0D9488] hover:text-[#0D9488] px-7 py-3.5 font-sans text-xs sm:text-sm font-semibold tracking-wide text-[#0B172A] transition-all cursor-pointer shadow-2xs"
                >
                  Request Technical Info
                  <ArrowRight className="h-4 w-4" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== FEATURES 3-COLUMN GRID ==================== */}
      <section className="bg-[#F4F7FA] py-16 sm:py-20 border-t border-slate-200/70">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
            <span className="font-mono text-xs uppercase tracking-[0.18em] text-[#0D9488] font-bold">
              ENGINEERING HIGHLIGHTS
            </span>
            <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#0B172A]">
              Core Platform <span className="text-[#EA7C14]">Features</span>
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-6xl mx-auto">
            {productFeatures.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="bg-white border border-slate-200 rounded-xl p-6 relative overflow-hidden group shadow-xs hover:shadow-md hover:border-[#EA7C14] transition-all duration-200"
                >
                  <div className="flex gap-4 items-start">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0D9488]/10 border border-[#0D9488]/20 text-[#0D9488] group-hover:bg-[#EA7C14]/10 group-hover:border-[#EA7C14]/30 group-hover:text-[#EA7C14] transition-colors">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h4 className="font-display text-base font-bold text-[#0B172A] group-hover:text-[#EA7C14] transition-colors">
                        {feat.title}
                      </h4>
                      <p className="font-sans text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                        {feat.desc}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ==================== SLIDE-OVER REQUISITION DRAWER ==================== */}
      <AnimatePresence>
        {isOrdering && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setIsOrdering(false);
                setOrderConfirmed(null);
              }}
              className="fixed inset-0 z-50 bg-[#0B172A]/60 backdrop-blur-xs"
            />

            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 28, stiffness: 220 }}
              className="fixed top-0 right-0 bottom-0 z-50 w-full max-w-lg h-[100dvh] bg-white shadow-2xl border-l border-slate-200 flex flex-col"
            >
              {/* Drawer Header */}
              <div className="p-6 border-b border-slate-200 bg-[#0B172A] text-white flex items-center justify-between">
                <div>
                  <h3 className="font-display text-lg font-bold">
                    Place Machine Order
                  </h3>
                  <p className="text-xs text-slate-300 font-sans mt-0.5">
                    Ananta Preserv-1 Fluidics Platform
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsOrdering(false);
                    setOrderConfirmed(null);
                  }}
                  aria-label="Close order drawer"
                  className="h-9 w-9 rounded-md bg-white/10 border border-white/15 flex items-center justify-center text-white hover:bg-[#EA7C14] hover:border-[#EA7C14] transition-colors cursor-pointer"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-6">
                {orderConfirmed ? (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="h-full flex flex-col justify-center items-center text-center space-y-6"
                  >
                    <div className="h-16 w-16 rounded-full border border-[#0D9488]/30 bg-[#0D9488]/10 flex items-center justify-center text-[#0D9488]">
                      <CheckCircle2 className="h-10 w-10" />
                    </div>

                    <div className="space-y-2">
                      <h4 className="font-display text-xl font-bold text-[#0B172A]">
                        Order Placed Successfully
                      </h4>
                      <p className="font-mono text-xs text-[#0D9488] font-bold">
                        TICKET ID: {orderConfirmed}
                      </p>
                    </div>

                    <p className="font-sans text-sm text-slate-600 leading-relaxed max-w-sm">
                      We have received your preservation requisition. An engineering manager from our Vadodara HQ will contact you within 24 hours to confirm invoicing, dispatch schedule, and technical specifications.
                    </p>

                    <button
                      type="button"
                      onClick={() => {
                        setIsOrdering(false);
                        setOrderConfirmed(null);
                      }}
                      className="px-8 py-3 rounded-md bg-[#0B172A] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#13233F] transition-colors cursor-pointer shadow-sm"
                    >
                      Close Portal
                    </button>
                  </motion.div>
                ) : (
                  <form onSubmit={handleSubmit(onPlaceOrder)} className="space-y-5 text-left">
                    {/* Tank Capacity Selection */}
                    <div className="space-y-2">
                      <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                        Tank Capacity Selection *
                      </label>
                      <div className="grid grid-cols-2 gap-4">
                        {["10L", "15L"].map((cap) => {
                          const isActive = selectedCapacity === cap;
                          return (
                            <label
                              key={cap}
                              className={`flex flex-col items-center justify-center p-4 border rounded-xl cursor-pointer transition-all ${
                                isActive
                                  ? "border-[#0D9488] bg-[#0D9488]/10 ring-1 ring-[#0D9488]"
                                  : "border-slate-200 bg-slate-50 hover:border-slate-300"
                              }`}
                            >
                              <input
                                type="radio"
                                value={cap}
                                {...register("capacity", { required: "Please select capacity" })}
                                className="sr-only"
                              />
                              <span className="font-display text-lg font-extrabold text-[#0B172A]">
                                {cap}trs
                              </span>
                              <span className="font-sans text-[11px] font-semibold text-slate-600 mt-1 uppercase tracking-wider">
                                {cap === "10L" ? "₹25,000 Core" : "₹27,000 Extended"}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      {errors.capacity && (
                        <span className="text-[10px] text-red-600 font-mono block mt-1">
                          {errors.capacity.message}
                        </span>
                      )}
                    </div>

                    {/* Quantity */}
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                        Requisition Quantity *
                      </label>
                      <input
                        type="number"
                        min={1}
                        {...register("quantity", { required: "Quantity required", min: 1 })}
                        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-[#0D9488]"
                      />
                    </div>

                    {/* Customer Name */}
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                        Contact Person Name *
                      </label>
                      <input
                        type="text"
                        {...register("customerName", { required: "Contact name is required" })}
                        placeholder="Dr. Rajesh Sharma"
                        className={`w-full rounded-lg border bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488] ${
                          errors.customerName ? "border-red-500" : "border-slate-300"
                        }`}
                      />
                      {errors.customerName && (
                        <span className="text-[10px] text-red-600 font-mono mt-0.5 block">
                          {errors.customerName.message}
                        </span>
                      )}
                    </div>

                    {/* Organization */}
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                        Hospital / Laboratory Name *
                      </label>
                      <input
                        type="text"
                        {...register("organization", { required: "Organization name is required" })}
                        placeholder="Dept. of Anatomy / Medical College"
                        className={`w-full rounded-lg border bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488] ${
                          errors.organization ? "border-red-500" : "border-slate-300"
                        }`}
                      />
                      {errors.organization && (
                        <span className="text-[10px] text-red-600 font-mono mt-0.5 block">
                          {errors.organization.message}
                        </span>
                      )}
                    </div>

                    {/* Email & Phone */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                          Email Address *
                        </label>
                        <input
                          type="email"
                          {...register("email", {
                            required: "Email is required",
                            pattern: { value: /^\S+@\S+$/i, message: "Invalid email" },
                          })}
                          placeholder="contact@hospital.org"
                          className={`w-full rounded-lg border bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488] ${
                            errors.email ? "border-red-500" : "border-slate-300"
                          }`}
                        />
                        {errors.email && (
                          <span className="text-[10px] text-red-600 font-mono mt-0.5 block">
                            {errors.email.message}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                          Phone Number *
                        </label>
                        <input
                          type="text"
                          {...register("phone", { required: "Phone is required" })}
                          placeholder="+91 98765 43210"
                          className={`w-full rounded-lg border bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488] ${
                            errors.phone ? "border-red-500" : "border-slate-300"
                          }`}
                        />
                        {errors.phone && (
                          <span className="text-[10px] text-red-600 font-mono mt-0.5 block">
                            {errors.phone.message}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Shipping Address */}
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                        Dispatch / Shipping Address *
                      </label>
                      <textarea
                        rows={3}
                        {...register("address", { required: "Shipping address is required" })}
                        placeholder="Complete lab or hospital delivery address..."
                        className={`w-full rounded-lg border bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488] ${
                          errors.address ? "border-red-500" : "border-slate-300"
                        }`}
                      />
                      {errors.address && (
                        <span className="text-[10px] text-red-600 font-mono mt-0.5 block">
                          {errors.address.message}
                        </span>
                      )}
                    </div>

                    {/* Special requirements */}
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-mono font-bold text-slate-600 uppercase tracking-widest">
                        Special Requisition Notes
                      </label>
                      <textarea
                        rows={2}
                        {...register("comments")}
                        placeholder="Any custom voltage or accessory requirements..."
                        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 font-sans text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0D9488]"
                      />
                    </div>

                    {/* Valuation Summary Card */}
                    <div className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-4 space-y-2 font-mono text-slate-700">
                      <div className="flex justify-between text-xs">
                        <span>Selected Model:</span>
                        <span className="font-bold text-[#0B172A]">
                          {selectedCapacity} Reservoir (₹{unitPrice.toLocaleString("en-IN")})
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span>Quantity:</span>
                        <span className="font-bold text-[#0B172A]">x {quantity}</span>
                      </div>
                      <div className="border-t border-slate-200 pt-2 flex justify-between items-baseline">
                        <span className="text-xs font-bold text-[#0B172A] uppercase">
                          Total Requisition Cost:
                        </span>
                        <span className="text-lg text-[#0D9488] font-bold">
                          ₹{totalPrice.toLocaleString("en-IN")}
                        </span>
                      </div>
                    </div>

                    {/* Submit Button */}
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#EA7C14] hover:bg-[#D96B08] py-3.5 font-sans text-xs font-bold uppercase tracking-widest text-white transition-colors shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      {isSubmitting
                        ? "TRANSMITTING REQUISITION..."
                        : "TRANSMIT DISPATCH REQUISITION"}
                    </button>
                  </form>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
