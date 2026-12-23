"use client";

import { useEffect, useState, useRef } from "react";
import Image from "next/image";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

export default function FlagshipSystems() {
  const containerRef = useRef<HTMLDivElement>(null);
  const spitRef = useRef<HTMLDivElement>(null);
  const vedaRef = useRef<HTMLDivElement>(null);

  // Spitting System Stats
  const [stats, setStats] = useState({
    precision: 0,
    recall: 0,
    f1: 0,
    map50: 0,
  });

  // AyurAI Dosha Classification Metrics
  const [dosha, setDosha] = useState({
    vata: 0,
    pitta: 0,
    kapha: 0,
  });

  // Simulated MediaPipe Coordinates
  const [landmarks, setLandmarks] = useState<
    { id: number; x: string; y: string; z: string }[]
  >([]);

  useEffect(() => {
    const initialLandmarks = Array.from({ length: 5 }).map((_, i) => ({
      id: i + 120,
      x: (0.45 + Math.random() * 0.1).toFixed(4),
      y: (0.62 + Math.random() * 0.1).toFixed(4),
      z: (-0.12 - Math.random() * 0.05).toFixed(4),
    }));
    setLandmarks(initialLandmarks);

    const interval = setInterval(() => {
      setLandmarks((prev) =>
        prev.map((item) => ({
          ...item,
          x: (parseFloat(item.x) + (Math.random() - 0.5) * 0.005).toFixed(4),
          y: (parseFloat(item.y) + (Math.random() - 0.5) * 0.005).toFixed(4),
          z: (parseFloat(item.z) + (Math.random() - 0.5) * 0.002).toFixed(4),
        }))
      );
    }, 150);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    if (prefersReducedMotion) {
      setStats({ precision: 96.8, recall: 94.2, f1: 95.5, map50: 97.1 });
      setDosha({ vata: 34.5, pitta: 41.2, kapha: 24.3 });
      return;
    }

    const objStats = { precision: 0, recall: 0, f1: 0, map50: 0 };
    const ctx = gsap.context(() => {
      gsap.to(objStats, {
        precision: 96.8,
        recall: 94.2,
        f1: 95.5,
        map50: 97.1,
        duration: 2.0,
        ease: "power2.out",
        scrollTrigger: {
          trigger: spitRef.current,
          start: "top 75%",
          toggleActions: "play none none none",
        },
        onUpdate: () => {
          setStats({
            precision: parseFloat(objStats.precision.toFixed(1)),
            recall: parseFloat(objStats.recall.toFixed(1)),
            f1: parseFloat(objStats.f1.toFixed(1)),
            map50: parseFloat(objStats.map50.toFixed(1)),
          });
        },
      });

      const objDosha = { vata: 0, pitta: 0, kapha: 0 };
      gsap.to(objDosha, {
        vata: 34.5,
        pitta: 41.2,
        kapha: 24.3,
        duration: 2.0,
        ease: "power2.out",
        scrollTrigger: {
          trigger: vedaRef.current,
          start: "top 75%",
          toggleActions: "play none none none",
        },
        onUpdate: () => {
          setDosha({
            vata: parseFloat(objDosha.vata.toFixed(1)),
            pitta: parseFloat(objDosha.pitta.toFixed(1)),
            kapha: parseFloat(objDosha.kapha.toFixed(1)),
          });
        },
      });
    }, containerRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      id="flagship-systems"
      ref={containerRef}
      className="relative bg-white py-20 sm:py-28 border-t border-slate-200/70 overflow-hidden"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-12 sm:space-y-16">
        {/* Centered Two-Tone Corporate Section Heading */}
        <div className="text-center max-w-2xl mx-auto space-y-2.5">
          <span className="inline-block font-mono text-xs uppercase tracking-[0.18em] text-[#EA7C14] font-bold">
            02 // FLAGSHIP SYSTEMS
          </span>
          <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-[#0B172A]">
            Flagship <span className="text-[#0D9488]">Systems</span>
          </h2>
        </div>

        {/* Case Study A: Spitting Detection */}
        <div
          ref={spitRef}
          className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start"
        >
          {/* Left Column: Pipeline & Info */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-2">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[#EA7C14] font-bold block">
                CASE STUDY A // INDUSTRIAL AI
              </span>
              <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#0B172A] tracking-tight leading-snug">
                AI-Based Spitting Detection &amp; Prevention
              </h3>
            </div>

            <p className="font-sans text-slate-600 text-sm sm:text-[15px] leading-relaxed">
              An end-to-end edge-computed artificial intelligence system designed for sanitary compliance and real-world civic enforcement. Utilizing a custom-trained lightweight object detection architecture, the system operates on low-resource hardware to identify compliance violations in real time.
            </p>

            {/* Pipeline flowchart */}
            <div className="space-y-3">
              <h4 className="font-mono text-[10px] uppercase tracking-widest text-[#0B172A] font-bold">
                INSPECTION PIPELINE FLOW
              </h4>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                <span className="border border-[#0D9488] text-[#0D9488] px-3 py-1 bg-[#0D9488]/10 rounded-md font-bold">
                  DETECT
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-slate-200 text-slate-700 bg-white px-3 py-1 rounded-md font-semibold">
                  VERIFY
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-slate-200 text-slate-700 bg-white px-3 py-1 rounded-md font-semibold">
                  IDENTIFY
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-slate-200 text-slate-700 bg-white px-3 py-1 rounded-md font-semibold">
                  RECORD
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-[#EA7C14] text-[#EA7C14] px-3 py-1 bg-[#EA7C14]/10 rounded-md font-bold">
                  ACT
                </span>
              </div>
            </div>

            {/* Academic Notes */}
            <div className="border-l-4 border-[#EA7C14] bg-white rounded-r-lg p-4 space-y-2 font-sans text-xs sm:text-[13px] text-slate-600 shadow-2xs">
              <p>
                <strong className="text-[#0B172A]">Face Re-Identification:</strong> Robust tracking vectors are built under variable lighting conditions using spatial and facial feature mappings to match actors across camera fields.
              </p>
              <p>
                <strong className="text-[#0B172A]">Academic Partnership &amp; Framework:</strong> Conducted in collaboration with <strong>Parul University</strong>, deployed as a field pilot within the national <strong>GATI 4.0</strong> system guidelines.
              </p>
            </div>
          </div>

          {/* Right Column: Deployment Photograph + Instrument Readout */}
          <div className="lg:col-span-6 w-full space-y-4">
            {/* Deployment Photograph with HUD Overlay */}
            <div className="relative aspect-[16/10] w-full rounded-xl overflow-hidden border border-slate-200 shadow-md bg-[#0B172A]">
              <Image
                src="/images/home/cap-computer-vision.jpg"
                alt="Industrial IP66 edge-AI vision camera deployed in a modern transit corridor"
                fill
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-cover object-center"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B172A]/75 via-transparent to-[#0B172A]/35" />

              {/* HUD Top Bar */}
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="inline-flex items-center gap-1.5 bg-[#0B172A]/80 backdrop-blur-sm text-white px-2.5 py-1 rounded border border-white/15 font-semibold">
                  <span className="h-2 w-2 rounded-full bg-[#0D9488] animate-pulse" />
                  LIVE_FEED // YOLOv11s_EDGE
                </span>
                <span className="bg-[#0B172A]/80 backdrop-blur-sm text-[#EA7C14] px-2.5 py-1 rounded border border-white/15 font-bold">
                  45.2 FPS
                </span>
              </div>

              {/* HUD Bottom Caption */}
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 font-mono text-[9px] text-white/95">
                <span className="bg-[#0D9488]/90 px-2 py-0.5 rounded font-bold tracking-wider">
                  VIOLATOR: 98.4%
                </span>
                <span className="bg-[#0B172A]/75 backdrop-blur-sm px-2 py-0.5 rounded border border-white/15">
                  COMPLIANCE: OK // THRESHOLD: 0.75
                </span>
              </div>
            </div>

            {/* White Instrument Readout Panel */}
            <div className="border border-slate-200 bg-white p-4 sm:p-5 rounded-xl shadow-xs font-mono space-y-3">
              <div className="flex justify-between items-center border-b border-slate-100 pb-2.5 text-[10px]">
                <span className="text-[#0B172A] font-bold">
                  INSTRUMENT READOUT // DETECT_MODE
                </span>
                <span className="text-[#0D9488] font-bold">LOC: 422,912</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="border border-slate-100 bg-[#F4F7FA] p-2.5 text-center rounded-lg">
                  <span className="text-[9px] text-slate-500 block uppercase">PRECISION</span>
                  <span className="text-base font-bold text-[#0D9488]">{stats.precision}%</span>
                </div>
                <div className="border border-slate-100 bg-[#F4F7FA] p-2.5 text-center rounded-lg">
                  <span className="text-[9px] text-slate-500 block uppercase">RECALL</span>
                  <span className="text-base font-bold text-[#0D9488]">{stats.recall}%</span>
                </div>
                <div className="border border-slate-100 bg-[#F4F7FA] p-2.5 text-center rounded-lg">
                  <span className="text-[9px] text-slate-500 block uppercase">F1 SCORE</span>
                  <span className="text-base font-bold text-[#0D9488]">{stats.f1}%</span>
                </div>
                <div className="border border-slate-100 bg-[#F4F7FA] p-2.5 text-center rounded-lg">
                  <span className="text-[9px] text-slate-500 block uppercase">mAP@50</span>
                  <span className="text-base font-bold text-[#0D9488]">{stats.map50}%</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Case Study B: AyurAI Veda */}
        <div
          ref={vedaRef}
          className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start"
        >
          {/* Left Column: Pipeline & Info */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-2">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[#EA7C14] font-bold block">
                CASE STUDY B // HEALTHCARE SYSTEMS
              </span>
              <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#0B172A] tracking-tight leading-snug">
                AyurAI Veda: Prakriti Parikshan (Dosha)
              </h3>
            </div>

            <p className="font-sans text-slate-600 text-sm sm:text-[15px] leading-relaxed">
              An algorithmic diagnostics engine mapping physiological optical inputs to classical Ayurvedic constitutions (Doshas). Using structural landmark extractors and physical texture normalizers, the platform runs local inference to perform automated Prakriti Parikshan.
            </p>

            {/* Pipeline flowchart */}
            <div className="space-y-3">
              <h4 className="font-mono text-[10px] uppercase tracking-widest text-[#0B172A] font-bold">
                DIAGNOSTICS PROCESSING STEPS
              </h4>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                <span className="border border-[#0D9488] text-[#0D9488] px-3 py-1 bg-[#0D9488]/10 rounded-md font-bold">
                  INPUT
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-slate-200 text-slate-700 bg-white px-3 py-1 rounded-md font-semibold">
                  LANDMARK
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-slate-200 text-slate-700 bg-white px-3 py-1 rounded-md font-semibold">
                  NORMALIZE
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-slate-200 text-slate-700 bg-white px-3 py-1 rounded-md font-semibold">
                  CLASSIFY
                </span>
                <span className="text-slate-400">→</span>
                <span className="border border-[#EA7C14] text-[#EA7C14] px-3 py-1 bg-[#EA7C14]/10 rounded-md font-bold">
                  CHAT
                </span>
              </div>
            </div>

            {/* Scientific Details */}
            <div className="border-l-4 border-[#0D9488] bg-white rounded-r-lg p-4 space-y-2 font-sans text-xs sm:text-[13px] text-slate-600 shadow-2xs">
              <p>
                <strong className="text-[#0B172A]">Landmarking &amp; Conversational Chatbot:</strong> Combines MediaPipe facial-mesh markers for physical taxonomy identification with a TF-IDF clinical chatbot trained on authentic Ayurvedic texts.
              </p>
              <p>
                <strong className="text-[#0B172A]">Shine-Normalization Correction:</strong> The team is integrating dynamic illumination correction vectors to counter varying shadow bias and skin reflectivity differences under natural sun vs artificial LED bulbs.
              </p>
            </div>
          </div>

          {/* Right Column: Diagnostics Photograph + Vertex Telemetry & Dosha Panel */}
          <div className="lg:col-span-6 w-full space-y-4">
            {/* Clinical Imaging Photograph with HUD Overlay */}
            <div className="relative aspect-[16/10] w-full rounded-xl overflow-hidden border border-slate-200 shadow-md bg-[#0B172A]">
              <Image
                src="/images/home/cap-medtech.jpg"
                alt="Non-invasive optical facial and biometric diagnostics imaging station"
                fill
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-cover object-right"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B172A]/75 via-transparent to-[#0B172A]/35" />

              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="inline-flex items-center gap-1.5 bg-[#0B172A]/80 backdrop-blur-sm text-white px-2.5 py-1 rounded border border-white/15 font-semibold">
                  <span className="h-2 w-2 rounded-full bg-[#EA7C14] animate-pulse" />
                  MEDIAPIPE MESH CORE v2
                </span>
                <span className="bg-[#0B172A]/80 backdrop-blur-sm text-[#0D9488] px-2.5 py-1 rounded border border-white/15 font-bold">
                  INDEXING_NODES
                </span>
              </div>

              <div className="absolute bottom-3 left-3 font-mono text-[9px] text-white/95">
                <span className="bg-[#EA7C14]/90 px-2 py-0.5 rounded font-bold tracking-wider">
                  SHINE_NORM: 1.024
                </span>
              </div>
            </div>

            {/* White Telemetry & Dosha Readout Panel */}
            <div className="border border-slate-200 bg-white p-4 sm:p-5 rounded-xl shadow-xs font-mono space-y-4">
              <div className="flex justify-between items-center border-b border-slate-100 pb-2.5 text-[10px]">
                <span className="text-[#0B172A] font-bold">
                  PHYSIOLOGICAL MESH // VERTEX DATA STREAM
                </span>
                <span className="text-[#EA7C14] font-bold">LANDMARK_MODE</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                {/* Compact Facial Landmark Diagram */}
                <div className="sm:col-span-4 h-28 border border-slate-100 bg-[#F4F7FA] rounded-lg flex items-center justify-center p-2">
                  <svg
                    className="w-full h-full text-[#0D9488]"
                    viewBox="0 0 100 100"
                    aria-hidden="true"
                  >
                    <path
                      d="M50 18 L36 36 L42 46 L58 46 L64 36 Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                    />
                    <circle cx="36" cy="36" r="2.2" fill="currentColor" />
                    <circle cx="64" cy="36" r="2.2" fill="currentColor" />
                    <circle cx="50" cy="18" r="2.2" fill="currentColor" />
                    <line
                      x1="50"
                      y1="18"
                      x2="50"
                      y2="58"
                      stroke="currentColor"
                      strokeWidth="0.9"
                      strokeDasharray="2,2"
                    />
                    <path
                      d="M50 46 L46 58 L54 58 Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.1"
                    />
                    <path
                      d="M40 72 Q50 82 60 72"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                    />
                  </svg>
                </div>

                {/* Live Vertex Coordinates */}
                <div className="sm:col-span-8 border border-slate-100 bg-[#F4F7FA] p-3 text-[9px] text-slate-600 space-y-1.5 rounded-lg">
                  {landmarks.map((mark) => (
                    <div key={mark.id} className="flex justify-between gap-2">
                      <span className="font-bold text-[#0B172A]">
                        VTX_{mark.id}
                      </span>
                      <span className="text-slate-500">
                        X:{mark.x} Y:{mark.y} Z:{mark.z}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 border-t border-slate-100 pt-3">
                <div className="text-center bg-[#F4F7FA] p-2.5 rounded-lg border border-slate-100">
                  <span className="text-[9px] text-slate-500 block uppercase">VATA</span>
                  <span className="text-base font-bold text-[#0B172A]">{dosha.vata}%</span>
                </div>
                <div className="text-center bg-[#F4F7FA] p-2.5 rounded-lg border border-slate-100">
                  <span className="text-[9px] text-slate-500 block uppercase">PITTA</span>
                  <span className="text-base font-bold text-[#EA7C14]">{dosha.pitta}%</span>
                </div>
                <div className="text-center bg-[#F4F7FA] p-2.5 rounded-lg border border-slate-100">
                  <span className="text-[9px] text-slate-500 block uppercase">KAPHA</span>
                  <span className="text-base font-bold text-[#0D9488]">{dosha.kapha}%</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
