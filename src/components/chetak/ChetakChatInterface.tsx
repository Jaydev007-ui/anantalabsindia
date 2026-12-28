"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import {
  Plus,
  Send,
  Square,
  Paperclip,
  X,
  Copy,
  Check,
  Download,
  FileText,
  FileSpreadsheet,
  FileCode2,
  Printer,
  Trash2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Sparkles,
  BookOpen,
  Calculator,
  FileCheck2,
  ArrowLeft,
  Cpu,
  AlertCircle,
  MessageSquare,
  Globe,
  ExternalLink,
  CheckCircle2,
  User as UserIcon,
  LogIn,
  Search,
  Wand2,
  PanelRightOpen,
  Upload,
  ChevronDown,
  Crown,
  Lock,
  PlayCircle,
} from "lucide-react";
import ChetakMarkdown from "./ChetakMarkdown";
import ChetakAuthModal, { ChetakPublicUser, ChetakUsageInfo } from "./ChetakAuthModal";
import ChetakCanvasPanel from "./ChetakCanvasPanel";
import ChetakPricingModal from "./ChetakPricingModal";
import ChetakTutorialModal from "./ChetakTutorialModal";
import type { OriginalityReport } from "@/lib/originality/types";
import {
  ManuscriptPartSpec,
  stripImagesForLlm,
  restoreImagesFromLlm,
  getTokensInChunk,
  splitDocumentIntoChunks,
  countReadableWords,
  stripDuplicateContinuationPreamble,
} from "@/lib/chetakChunker";
import {
  BlockAuditResult,
  ExtractedFigureItem,
  ParsedDocBlock,
  PlagiarismAuditReport,
  computeDocumentPlagiarismReport,
  countMarkdownTablesClient,
  groupProseBlocksIntoBatches,
  injectExtractedImagesIntoMarkdown,
  parseDocumentBlocks,
  reassembleDocumentBlocks,
} from "@/lib/chetakPlagiarismEngine";
import {
  canRunBrowserDocxEngine,
  detectPdfPageCountFromBytes,
  extractDocxFromBytesBrowser,
  patchDocxBytesBrowser,
} from "@/lib/chetakDocxBrowser";
import { isResearchPaperOrReportRequest } from "@/lib/chetakPlans";
import {
  ChetakVerificationReport,
  analyzeDocumentAiAndPlagiarism,
} from "@/lib/chetakAiReport";
import { buildChetakVerificationReportHtml } from "@/lib/chetakReportHtml";

type ChatMode = "general" | "research" | "find_journal";
type ChetakModelTier = "chetak-go" | "chetak-1.1" | "chetak-1.2-low" | "chetak-1.2-medium" | "chetak-1.2-high";
type ExportFormat = "docx" | "pdf" | "tex" | "csv" | "md" | "txt" | "json";

// Toggle to re-enable Chetak GO in the live UI once the Sovereign model server is linked.
const SHOW_CHETAK_GO_IN_UI = true;

const CHETAK_MODEL_OPTIONS: Array<{
  id: ChetakModelTier;
  label: string;
  shortLabel: string;
  tierBadge?: string;
  description: string;
  group: "go" | "1.1" | "1.2";
}> = [
  {
    id: "chetak-go",
    label: "Chetak GO",
    shortLabel: "Chetak GO",
    tierBadge: "Free",
    description: "Free unlimited upon login • Fast everyday AI",
    group: "go",
  },
  {
    id: "chetak-1.1",
    label: "Chetak 1.1",
    shortLabel: "Chetak 1.1",
    tierBadge: "Auto",
    description: "Fast, versatile scientific & research intelligence",
    group: "1.1",
  },
  {
    id: "chetak-1.2-low",
    label: "Chetak 1.2 • Low",
    shortLabel: "Chetak 1.2 Low",
    tierBadge: "Low",
    description: "Lightning-fast lightweight reasoning",
    group: "1.2",
  },
  {
    id: "chetak-1.2-medium",
    label: "Chetak 1.2 • Medium",
    shortLabel: "Chetak 1.2 Med",
    tierBadge: "Medium",
    description: "Balanced deep scientific & technical synthesis",
    group: "1.2",
  },
  {
    id: "chetak-1.2-high",
    label: "Chetak 1.2 • High",
    shortLabel: "Chetak 1.2 High",
    tierBadge: "High",
    description: "Maximum-depth reasoning & complex research",
    group: "1.2",
  },
];

interface MathVerificationBadge {
  total_equations_detected: number;
  valid_syntax_count: number;
  mathematically_correct_count?: number;
}

interface AgentStepItem {
  id: string;
  agent: string;
  status: "running" | "done" | "skipped";
  detail: string;
}

interface SourceItem {
  id: string;
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  citations?: number;
  doi?: string;
  url: string;
  sourceType: "journal" | "preprint" | "encyclopedia" | "web";
}

interface MessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  attachmentName?: string;
  mode?: ChatMode;
  error?: boolean;
  mathAudit?: MathVerificationBadge;
  agentSteps?: AgentStepItem[];
  sources?: SourceItem[];
  showDataUploader?: boolean;
}

interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  mode: ChatMode;
  messages: MessageItem[];
}

interface HealthStatus {
  online: boolean;
  model?: string;
  device?: string;
  gpu?: {
    device_name?: string;
    free_vram_mb?: number;
    total_vram_mb?: number;
  };
  detail?: string;
}

const STORAGE_KEY = "chetak_v1_2_chat_sessions_v1";

const MODE_OPTIONS: Array<{
  id: ChatMode;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "general", label: "General GPT", shortDesc: "Pure conversational & technical AI", icon: Sparkles },
  { id: "research", label: "Research AI", shortDesc: "Full Springer paper + Canvas", icon: BookOpen },
  { id: "find_journal", label: "Find Journal", shortDesc: "Upload paper → Journals & Conferences", icon: Search },
];

function createEmptySession(mode: ChatMode = "general"): ChatSession {
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: "New Chat",
    updatedAt: new Date().toISOString(),
    mode,
    messages: [],
  };
}

export default function ChetakChatInterface() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [mode, setMode] = useState<ChatMode>("general");
  const [modelTier, setModelTier] = useState<ChetakModelTier>(SHOW_CHETAK_GO_IN_UI ? "chetak-go" : "chetak-1.1");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<{ name: string; content: string; meta?: string; preview?: string } | null>(null);
  const [extractingFile, setExtractingFile] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [health, setHealth] = useState<HealthStatus>({ online: false });
  const [neuralActive, setNeuralActive] = useState<boolean>(false);
  const [neuralVersion, setNeuralVersion] = useState<string>("");
  const [checkingHealth, setCheckingHealth] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openExportMenuId, setOpenExportMenuId] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [usageLimitModal, setUsageLimitModal] = useState<string | null>(null);
  const [diagramGateModal, setDiagramGateModal] = useState<string | null>(null);
  const [researchSubModal, setResearchSubModal] = useState<string | null>(null);
  const [redirectToast, setRedirectToast] = useState<string | null>(null);
  const redirectToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingResearchRedirectRef = useRef<{
    prompt: string;
    attachmentText: string;
    attachmentName?: string;
  } | null>(null);
  const pendingDiagramRequestRef = useRef<{
    prompt: string;
    mode: ChatMode;
    attachmentText: string;
    attachmentName?: string;
    userMsgId: string;
    assistantMsgId: string;
  } | null>(null);
  const [authUser, setAuthUser] = useState<ChetakPublicUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authUsage, setAuthUsage] = useState<ChetakUsageInfo | null>(null);
  const autoPromptedLoginRef = useRef(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<"login" | "register" | "account" | null>(null);
  const [pricingModalOpen, setPricingModalOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialIsWelcome, setTutorialIsWelcome] = useState(false);
  const [humanizeEnabled, setHumanizeEnabled] = useState(true);
  const [humanizingId, setHumanizingId] = useState<string | null>(null);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [canvasTitle, setCanvasTitle] = useState("Chetak Scientific Paper");
  const [canvasContent, setCanvasContent] = useState("");
  const [canvasMsgId, setCanvasMsgId] = useState<string | null>(null);
  const [canvasProgressLabel, setCanvasProgressLabel] = useState<string | null>(null);
  const [uploadingCanvasFile, setUploadingCanvasFile] = useState(false);
  const [isRemovingPlagiarism, setIsRemovingPlagiarism] = useState(false);
  const [isCheckingAiPlagiarism, setIsCheckingAiPlagiarism] = useState(false);
  const [canvasSourceFile, setCanvasSourceFile] = useState<{
    file: File;
    name: string;
    kind: "docx" | "pdf" | "other";
    tableCount: number;
    imageCount: number;
    equationCount: number;
    docxProseParagraphs?: Array<{ id: string; text: string }>;
    docxPreviewBlocks?: ParsedDocBlock[];
    inlineXmlDisplayMap?: Record<string, string>;
  } | null>(null);
  const [canvasDocxRewrittenMap, setCanvasDocxRewrittenMap] = useState<Record<string, string> | null>(null);
  const [canvasDocxManualEdited, setCanvasDocxManualEdited] = useState(false);
  const [canvasPlagiarismReport, setCanvasPlagiarismReport] = useState<PlagiarismAuditReport | null>(null);
  const [canvasVerificationReport, setCanvasVerificationReport] = useState<ChetakVerificationReport | null>(null);
  const [canvasOriginalityReport, setCanvasOriginalityReport] = useState<OriginalityReport | null>(null);
  const [rewriteStrength, setRewriteStrength] = useState<1 | 2 | 3>(3);
  const [canvasPrePlagiarismSnapshot, setCanvasPrePlagiarismSnapshot] = useState<string | null>(null);
  const [canvasPlagiarismError, setCanvasPlagiarismError] = useState<string | null>(null);
  const logoDataUriCacheRef = useRef<Record<string, string | null>>({});
  const [canvasReferenceSources, setCanvasReferenceSources] = useState<
    Array<{ id: string; name: string; text: string }>
  >([]);
  const [researchFindings, setResearchFindings] = useState<Array<{ name: string; content: string; pages: number }>>([]);
  const [extractingFindings, setExtractingFindings] = useState(false);
  const [isChetakSubdomain, setIsChetakSubdomain] = useState(false);
  const [viewportBox, setViewportBox] = useState<{ height: string; top: number }>({
    height: "100dvh",
    top: 0,
  });
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  // Lock dark background & sync with mobile visualViewport so opening the virtual keyboard
  // NEVER pushes the chat header upward or reveals a white footer gap underneath.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlBg = html.style.backgroundColor;
    const prevBodyBg = body.style.backgroundColor;
    const prevBodyOverflow = body.style.overflow;
    const prevOverscroll = html.style.overscrollBehavior;

    html.style.backgroundColor = "#0B1120";
    body.style.backgroundColor = "#0B1120";
    body.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (!vv) {
        setViewportBox({ height: "100dvh", top: 0 });
        setIsKeyboardOpen(false);
        return;
      }
      const nextHeight = Math.round(vv.height);
      const nextTop = Math.max(0, Math.round(vv.offsetTop));
      const keyboardVisible = window.innerWidth < 768 && window.innerHeight - vv.height > 120;
      setIsKeyboardOpen(keyboardVisible);
      setViewportBox({
        height: `${nextHeight}px`,
        top: nextTop,
      });
      if (keyboardVisible && window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateViewport);
    vv?.addEventListener("scroll", updateViewport);
    window.addEventListener("resize", updateViewport);

    return () => {
      vv?.removeEventListener("resize", updateViewport);
      vv?.removeEventListener("scroll", updateViewport);
      window.removeEventListener("resize", updateViewport);
      html.style.backgroundColor = prevHtmlBg;
      body.style.backgroundColor = prevBodyBg;
      body.style.overflow = prevBodyOverflow;
      html.style.overscrollBehavior = prevOverscroll;
    };
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/chetak/auth/me", {
        cache: "no-store",
        credentials: "include",
      });
      if (!res.ok) return;
      const data = await res.json();
      setGoogleEnabled(Boolean(data?.googleEnabled));
      if (data?.authenticated && data?.user) {
        setAuthUser(data.user);
        setAuthUsage(data.usage || null);
      } else {
        setAuthUser(null);
        setAuthUsage(null);
      }
    } catch {
      // ignore transient auth check errors
    } finally {
      setAuthChecked(true);
    }
  }, []);

  // Enforce login-first experience on initial visit (Chetak GO is free & unlimited upon login)
  useEffect(() => {
    if (!authChecked) return;
    if (!authUser) {
      if (!autoPromptedLoginRef.current) {
        autoPromptedLoginRef.current = true;
        setAuthModalMode("login");
      }
    } else {
      autoPromptedLoginRef.current = false;
    }
  }, [authChecked, authUser]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsChetakSubdomain(window.location.hostname === "chetak.anantalabsindia.org");
      const params = new URLSearchParams(window.location.search);
      const authStatus = params.get("auth");
      const authError = params.get("auth_error");
      if (authStatus === "google_ok" || authError) {
        if (authError) {
          alert(`Google Sign-In failed (${authError.replace(/_/g, " ")}). Please try again.`);
        }
        window.history.replaceState({}, "", window.location.pathname);
      }
    }
    refreshAuthStatus();

    const handleVisibility = () => {
      if (document.visibilityState === "visible") refreshAuthStatus();
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "chetak_auth_sync") refreshAuthStatus();
    };
    window.addEventListener("pageshow", refreshAuthStatus);
    window.addEventListener("focus", refreshAuthStatus);
    window.addEventListener("storage", handleStorage);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("pageshow", refreshAuthStatus);
      window.removeEventListener("focus", refreshAuthStatus);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refreshAuthStatus]);

  // Show welcome tutorial video popup once for every newly logged-in user
  useEffect(() => {
    if (!authUser?.id || typeof window === "undefined") return;
    try {
      const seenKey = `chetak_tutorial_seen_v1_${authUser.id}`;
      if (!localStorage.getItem(seenKey)) {
        localStorage.setItem(seenKey, "1");
        setTutorialIsWelcome(true);
        setTutorialOpen(true);
      }
    } catch {
      // ignore storage errors
    }
  }, [authUser?.id]);

  // Lightweight presence heartbeat so Admin Panel accurately shows online/active users
  useEffect(() => {
    if (!authUser?.id || typeof window === "undefined") return;

    const sendHeartbeat = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/chetak/auth/heartbeat", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      }).catch(() => {});
    };

    sendHeartbeat();
    const intervalId = window.setInterval(sendHeartbeat, 45000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") sendHeartbeat();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [authUser?.id]);

  useEffect(() => {
    return () => {
      if (redirectToastTimerRef.current) {
        clearTimeout(redirectToastTimerRef.current);
      }
    };
  }, []);

  const showRedirectToast = useCallback((msg: string) => {
    setRedirectToast(msg);
    if (redirectToastTimerRef.current) {
      clearTimeout(redirectToastTimerRef.current);
    }
    redirectToastTimerRef.current = setTimeout(() => {
      setRedirectToast(null);
    }, 5000);
  }, []);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const chatScrollContainerRef = useRef<HTMLElement | null>(null);
  const canvasMsgIdRef = useRef<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const findingsInputRef = useRef<HTMLInputElement | null>(null);
  const canvasWorkAbortRef = useRef<AbortController | null>(null);
  const canvasObjectUrlsRef = useRef<string[]>([]);

  const revokeCanvasObjectUrls = useCallback(() => {
    for (const url of canvasObjectUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    canvasObjectUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => revokeCanvasObjectUrls();
  }, [revokeCanvasObjectUrls]);

  useEffect(() => {
    canvasMsgIdRef.current = canvasMsgId;
  }, [canvasMsgId]);

  // Load persisted sessions
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatSession[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSessions(parsed);
          setActiveSessionId(parsed[0].id);
          setMode(parsed[0].mode || "general");
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    const fresh = createEmptySession("general");
    setSessions([fresh]);
    setActiveSessionId(fresh.id);
  }, []);

  // Debounced, quota-safe session persistence (never blocks streaming frames with heavy JSON serialization)
  useEffect(() => {
    if (sessions.length === 0 || isStreaming) return;
    const timer = setTimeout(() => {
      const saveSafely = (list: ChatSession[]) => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      };
      try {
        saveSafely(sessions.slice(0, 30));
      } catch {
        try {
          saveSafely(sessions.slice(0, 10));
        } catch {
          try {
            // Strip large inline base64 images from older inactive sessions so active manuscript saves reliably
            const compacted = sessions.slice(0, 6).map((s, sIdx) =>
              sIdx === 0
                ? s
                : {
                    ...s,
                    messages: s.messages.map((m) => ({
                      ...m,
                      content: m.content.replace(
                        /!\[([^\]]*)\]\(data:image\/[^)]+\)/g,
                        "[Embedded Image]"
                      ),
                    })),
                  }
            );
            saveSafely(compacted);
          } catch {
            // ignore unrecoverable storage quota errors
          }
        }
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [sessions, isStreaming]);

  // Check CHETAK v1.2 health
  const checkHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const [res, neuralRes] = await Promise.all([
        fetch("/api/chetak/health", { cache: "no-store" }),
        fetch("/api/chetak/neural/status", { cache: "no-store" }).catch(() => null),
      ]);
      const data = await res.json();
      setHealth(data);
      if (neuralRes && neuralRes.ok) {
        const nData = await neuralRes.json().catch(() => ({}));
        setNeuralActive(Boolean(nData?.active));
        setNeuralVersion(typeof nData?.model_version === "string" ? nData.model_version : "");
      } else {
        setNeuralActive(false);
        setNeuralVersion("");
      }
    } catch {
      setHealth({ online: false, detail: "Unable to reach health endpoint." });
      setNeuralActive(false);
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    checkHealth();
    const timer = setInterval(checkHealth, 30000);
    return () => clearInterval(timer);
  }, [checkHealth]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];

  // Auto-scroll to bottom on message updates
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeSession?.messages.length, isStreaming]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  }, [input]);

  const handleNewChat = () => {
    if (isStreaming) {
      abortRef.current?.abort();
      canvasWorkAbortRef.current?.abort();
      setCanvasProgressLabel(null);
      setIsStreaming(false);
    }
    const fresh = createEmptySession(mode);
    setSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
    setAttachment(null);
    setResearchFindings([]);
    setOpenExportMenuId(null);
    setMobileSidebarOpen(false);
  };

  const handleDeleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (next.length === 0) {
        const fresh = createEmptySession("general");
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSessionId === id) {
        setActiveSessionId(next[0].id);
        setMode(next[0].mode || "general");
      }
      return next;
    });
  };

  const extractFileUpTo100Pages = async (
    file: File,
    options?: {
      isCanvas?: boolean;
      signal?: AbortSignal;
      onProgress?: (label: string, partialMarkdown?: string) => void;
    }
  ): Promise<{
    ok: boolean;
    authRequired?: boolean;
    aborted?: boolean;
    error?: string;
    name: string;
    text: string;
    pages: number;
    totalPagesInFile: number;
    charCount: number;
    wordCount: number;
    imageCount: number;
    tableCount: number;
    equationCount: number;
    isImage?: boolean;
    imageDataUri?: string;
    fileKind?: "docx" | "pdf" | "other";
    docxProseParagraphs?: Array<{ id: string; text: string }>;
    docxPreviewBlocks?: ParsedDocBlock[];
    inlineXmlDisplayMap?: Record<string, string>;
  }> => {
    const lowerFileName = file.name.toLowerCase();

    // Fast Browser-Native Lossless .docx Extraction (handles 18–100+ MB / 50–100+ page Word papers with ZERO Vercel 4.5 MB limit!)
    if (lowerFileName.endsWith(".docx") && canRunBrowserDocxEngine()) {
      try {
        options?.onProgress?.(`Opening "${file.name}" directly in browser (locking diagrams & tables)…`);
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const extracted = await extractDocxFromBytesBrowser(rawBytes);
        if (options?.isCanvas) {
          revokeCanvasObjectUrls();
          canvasObjectUrlsRef.current = extracted.objectUrls;
        }
        if (!extracted.text) {
          return {
            ok: false,
            error: "Could not read text from this .docx file.",
            name: file.name,
            text: "",
            pages: 0,
            totalPagesInFile: 0,
            charCount: 0,
            wordCount: 0,
            imageCount: 0,
            tableCount: 0,
            equationCount: 0,
          };
        }
        const finalText =
          extracted.actualPages > 100
            ? `${extracted.text}\n\n> *[Extracted pages 1–100 of ${extracted.actualPages} total pages.]*`
            : extracted.text;
        return {
          ok: true,
          name: file.name,
          text: finalText,
          pages: extracted.pages,
          totalPagesInFile: extracted.actualPages,
          charCount: finalText.length,
          wordCount: extracted.wordCount,
          imageCount: extracted.imageCount,
          tableCount: extracted.tableCount,
          equationCount: extracted.equationCount,
          fileKind: "docx",
          docxProseParagraphs: extracted.proseParagraphs,
          docxPreviewBlocks: extracted.previewBlocks,
          inlineXmlDisplayMap: extracted.inlineXmlDisplayMap,
        };
      } catch (docxErr: unknown) {
        // Fall back to server extraction only if file size fits safely under Vercel's 4 MB limit
        if (file.size > 3.8 * 1024 * 1024) {
          const msg = docxErr instanceof Error ? docxErr.message : "Failed to parse .docx archive.";
          return {
            ok: false,
            error: msg,
            name: file.name,
            text: "",
            pages: 0,
            totalPagesInFile: 0,
            charCount: 0,
            wordCount: 0,
            imageCount: 0,
            tableCount: 0,
            equationCount: 0,
          };
        }
      }
    }

    // Stateless Chunked Binary Upload for Large PDFs (> 3.5 MB up to 50 MB) bypassing Vercel's 4.5 MB limit
    let data: Record<string, unknown> = {};
    if (lowerFileName.endsWith(".pdf") && file.size > 3.5 * 1024 * 1024) {
      if (file.size > 50 * 1024 * 1024) {
        return {
          ok: false,
          error: "PDF exceeds the 50 MB limit. Please compress it or upload as .docx.",
          name: file.name,
          text: "",
          pages: 0,
          totalPagesInFile: 0,
          charCount: 0,
          wordCount: 0,
          imageCount: 0,
          tableCount: 0,
          equationCount: 0,
        };
      }
      const pdfBytes = new Uint8Array(await file.arrayBuffer());
      const detectedPages = detectPdfPageCountFromBytes(pdfBytes);

      options?.onProgress?.(`Initializing large PDF upload for "${file.name}" (${(file.size / 1024 / 1024).toFixed(1)} MB)…`);
      const startRes = await fetch("/api/chetak/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: options?.signal,
        body: JSON.stringify({
          action: "pdf_upload_start",
          fileName: file.name,
          totalBytes: file.size,
        }),
      });
      const startData = (await startRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (startRes.status === 401 || startData?.code === "AUTH_REQUIRED") {
        return {
          ok: false,
          authRequired: true,
          name: file.name,
          text: "",
          pages: 0,
          totalPagesInFile: 0,
          charCount: 0,
          wordCount: 0,
          imageCount: 0,
          tableCount: 0,
          equationCount: 0,
        };
      }
      if (!startRes.ok || typeof startData?.uploadToken !== "string") {
        return {
          ok: false,
          error: String(startData?.error || `Upload failed (HTTP ${startRes.status}).`),
          name: file.name,
          text: "",
          pages: 0,
          totalPagesInFile: 0,
          charCount: 0,
          wordCount: 0,
          imageCount: 0,
          tableCount: 0,
          equationCount: 0,
        };
      }

      const CHUNK_BYTES = 3 * 1024 * 1024; // 3 MB (exact multiple of 256 KB required by Google resumable uploads)
      const uploadToken = startData.uploadToken;
      let offset = 0;
      let partData: Record<string, unknown> = {};
      while (offset < pdfBytes.byteLength) {
        if (options?.signal?.aborted) {
          return {
            ok: false,
            aborted: true,
            name: file.name,
            text: "",
            pages: detectedPages,
            totalPagesInFile: detectedPages,
            charCount: 0,
            wordCount: 0,
            imageCount: 0,
            tableCount: 0,
            equationCount: 0,
          };
        }
        const end = Math.min(offset + CHUNK_BYTES, pdfBytes.byteLength);
        const isFinal = end >= pdfBytes.byteLength;
        options?.onProgress?.(
          `Uploading "${file.name}" — ${(end / 1024 / 1024).toFixed(1)} / ${(pdfBytes.byteLength / 1024 / 1024).toFixed(1)} MB${isFinal ? " (extracting pages 1–12…)" : "…"}`
        );
        const slice = pdfBytes.slice(offset, end);
        const fd = new FormData();
        fd.append("action", "pdf_upload_part");
        fd.append("uploadToken", uploadToken);
        fd.append("offset", String(offset));
        fd.append("isFinal", isFinal ? "1" : "0");
        fd.append("fileName", file.name);
        fd.append("totalPages", String(detectedPages));
        fd.append("chunk", new Blob([slice.buffer as ArrayBuffer], { type: "application/pdf" }), "chunk.pdf");

        const partRes = await fetch("/api/chetak/extract", {
          method: "POST",
          body: fd,
          signal: options?.signal,
        });
        partData = (await partRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (!partRes.ok) {
          return {
            ok: false,
            error: String(partData?.error || `PDF upload interrupted (HTTP ${partRes.status}).`),
            name: file.name,
            text: "",
            pages: detectedPages,
            totalPagesInFile: detectedPages,
            charCount: 0,
            wordCount: 0,
            imageCount: 0,
            tableCount: 0,
            equationCount: 0,
          };
        }
        offset = end;
      }
      data = partData;
    } else {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("chunked", "1");
      if (options?.isCanvas) formData.append("canvas_mode", "1");

      const res = await fetch("/api/chetak/extract", {
        method: "POST",
        body: formData,
        signal: options?.signal,
      });
      const rawBody = await res.text();
      try {
        data = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      } catch {
        return {
          ok: false,
          error:
            res.status === 413
              ? "File exceeds server upload limit (HTTP 413). Please try uploading a .docx or smaller PDF."
              : `Document extraction returned an unexpected response (HTTP ${res.status}).`,
          name: file.name,
          text: "",
          pages: 0,
          totalPagesInFile: 0,
          charCount: 0,
          wordCount: 0,
          imageCount: 0,
          tableCount: 0,
          equationCount: 0,
        };
      }
      if (res.status === 401 || data?.code === "AUTH_REQUIRED") {
        return {
          ok: false,
          authRequired: true,
          name: file.name,
          text: "",
          pages: 0,
          totalPagesInFile: 0,
          charCount: 0,
          wordCount: 0,
          imageCount: 0,
          tableCount: 0,
          equationCount: 0,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          error: String(data?.error || `Could not extract text & figures (HTTP ${res.status}).`),
          name: file.name,
          text: "",
          pages: 0,
          totalPagesInFile: 0,
          charCount: 0,
          wordCount: 0,
          imageCount: 0,
          tableCount: 0,
          equationCount: 0,
        };
      }
    }

    const previewBlocks = Array.isArray(data?.docxPreviewBlocks)
      ? (data.docxPreviewBlocks as ParsedDocBlock[])
      : undefined;
    let combinedText =
      data?.reconstructFromBlocks && previewBlocks
        ? previewBlocks.map((b) => b.raw).join("\n\n").trim()
        : String(data?.text || "");

    if (!combinedText && data?.done !== false) {
      return {
        ok: false,
        error: String(data?.error || "Could not extract text & figures from this document."),
        name: file.name,
        text: "",
        pages: 0,
        totalPagesInFile: 0,
        charCount: 0,
        wordCount: 0,
        imageCount: 0,
        tableCount: 0,
        equationCount: 0,
      };
    }

    const docName = String(data?.name || file.name);
    const totalPages = Math.min(Number(data?.pages) || 1, 100);
    const totalPagesInFile = Number(data?.totalPagesInFile) || totalPages;
    const chunkSize = Math.max(4, Number(data?.pageChunkSize) || 12);
    const extractedImages = Array.isArray(data?.extractedImages)
      ? (data.extractedImages as ExtractedFigureItem[])
      : [];

    // Multi-chunk 100-page PDF continuation loop
    if (data?.done === false && typeof data?.geminiFileUri === "string") {
      let pageStart = Number(data?.nextPageStart) || chunkSize + 1;
      const geminiFileUri = data.geminiFileUri;
      const geminiFileName = String(data?.geminiFileName || "");

      options?.onProgress?.(
        `Extracting "${docName}" — Pages 1–${pageStart - 1} of ${totalPages} complete…`,
        combinedText
      );

      while (pageStart <= totalPages) {
        if (options?.signal?.aborted) {
          return {
            ok: false,
            aborted: true,
            name: docName,
            text: combinedText,
            pages: totalPages,
            totalPagesInFile,
            charCount: combinedText.length,
            wordCount: countReadableWords(combinedText),
            imageCount: extractedImages.length,
            tableCount: countMarkdownTablesClient(combinedText),
            equationCount: 0,
            fileKind: "pdf",
          };
        }

        const pageEnd = Math.min(pageStart + chunkSize - 1, totalPages);
        const isFinalChunk = pageEnd >= totalPages;
        const pct = Math.round(((pageStart - 1) / Math.max(1, totalPages)) * 100);
        options?.onProgress?.(
          `Extracting "${docName}" — Pages ${pageStart}–${pageEnd} of ${totalPages} (${pct}%)…`,
          combinedText
        );

        let chunkText = "";
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 2000));
            if (options?.signal?.aborted) break;
          }
          try {
            const cRes = await fetch("/api/chetak/extract", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: options?.signal,
              body: JSON.stringify({
                action: "pdf_chunk",
                geminiFileUri,
                geminiFileName,
                fileName: docName,
                pageStart,
                pageEnd,
                totalPages,
                isFinalChunk,
              }),
            });
            const cData = await cRes.json().catch(() => ({}));
            if (cRes.ok && typeof cData?.text === "string" && cData.text.trim()) {
              chunkText = cData.text.trim();
              break;
            }
          } catch (err: unknown) {
            if ((err as { name?: string })?.name === "AbortError") break;
          }
        }

        if (chunkText) {
          combinedText = combinedText ? `${combinedText}\n\n${chunkText}` : chunkText;
          options?.onProgress?.(
            `Extracting "${docName}" — Pages 1–${pageEnd} of ${totalPages} loaded…`,
            combinedText
          );
        }
        pageStart = pageEnd + 1;
      }

      if (extractedImages.length > 0) {
        const injected = injectExtractedImagesIntoMarkdown(combinedText, extractedImages);
        combinedText = injected.markdown;
      }
    }

    if (totalPagesInFile > 100) {
      combinedText = `${combinedText}\n\n> *[Extracted pages 1–100 of ${totalPagesInFile} total pages.]*`;
    }

    const lowerName = docName.toLowerCase();
    const detectedKind: "docx" | "pdf" | "other" =
      data?.fileKind === "docx" || lowerName.endsWith(".docx")
        ? "docx"
        : data?.fileKind === "pdf" || lowerName.endsWith(".pdf")
        ? "pdf"
        : "other";

    return {
      ok: true,
      name: docName,
      text: combinedText,
      pages: totalPages,
      totalPagesInFile,
      charCount: combinedText.length,
      wordCount: countReadableWords(combinedText),
      imageCount: Math.max(Number(data?.imageCount) || 0, extractedImages.length),
      tableCount: Math.max(Number(data?.tableCount) || 0, countMarkdownTablesClient(combinedText)),
      equationCount: Number(data?.equationCount) || 0,
      isImage: Boolean(data?.isImage),
      imageDataUri: typeof data?.imageDataUri === "string" ? data.imageDataUri : undefined,
      fileKind: detectedKind,
      docxProseParagraphs: Array.isArray(data?.docxProseParagraphs)
        ? (data.docxProseParagraphs as Array<{ id: string; text: string }>)
        : undefined,
      docxPreviewBlocks: previewBlocks,
      inlineXmlDisplayMap:
        data?.inlineXmlDisplayMap && typeof data.inlineXmlDisplayMap === "object"
          ? (data.inlineXmlDisplayMap as Record<string, string>)
          : undefined,
    };
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!authUser) {
      e.target.value = "";
      setAuthModalMode("login");
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    setExtractingFile(true);
    try {
      const result = await extractFileUpTo100Pages(file, { isCanvas: false });
      if (result.authRequired) {
        setAuthModalMode("login");
        return;
      }
      if (!result.ok || !result.text) {
        alert(result.error || "Could not extract text from this file.");
        return;
      }
      const metaLabel = result.isImage
        ? "image"
        : result.pages
          ? `${result.pages}${result.totalPagesInFile > 100 ? "/100+" : ""} pages`
          : `${Math.round(result.charCount / 100) / 10}k chars`;
      setAttachment({
        name: result.name,
        content: result.text,
        meta: metaLabel,
        preview: result.imageDataUri,
      });
    } catch {
      alert("Failed to read uploaded file.");
    } finally {
      setExtractingFile(false);
      e.target.value = "";
    }
  };

  const handleResearchFindingsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!authUser) {
      e.target.value = "";
      setAuthModalMode("login");
      return;
    }
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setExtractingFindings(true);
    try {
      const added: Array<{ name: string; content: string; pages: number }> = [];
      for (const file of files) {
        const result = await extractFileUpTo100Pages(file, { isCanvas: false });
        if (result.authRequired) {
          setAuthModalMode("login");
          return;
        }
        if (result.ok && result.text) {
          const estPages =
            result.pages || Math.max(1, Math.round(countReadableWords(result.text) / 420));
          added.push({
            name: result.name,
            content: result.text,
            pages: estPages,
          });
        } else {
          alert(result.error || `Could not extract data from ${file.name}`);
        }
      }
      if (added.length > 0) {
        setResearchFindings((prev) => [...prev, ...added]);
      }
    } catch {
      alert("Failed to extract uploaded research findings.");
    } finally {
      setExtractingFindings(false);
      e.target.value = "";
    }
  };

  const replaceInlineXmlTokensForDisplay = (
    blockId: string,
    text: string,
    displayMap?: Record<string, string>
  ): string => {
    if (!text.includes("⟦X")) return text;
    return text.replace(/⟦X\d+⟧/g, (tok) => displayMap?.[`${blockId}:${tok}`] ?? "");
  };

  const canUseChetak12 = Boolean(
    authUsage?.allowsChetak12 ||
      authUser?.allowsChetak12 ||
      authUsage?.unlimited ||
      authUser?.unlimited
  );

  const handleUploadToCanvas = async (
    file: File,
    options?: { autoRemovePlagiarism?: boolean }
  ) => {
    if (!authUser) {
      setAuthModalMode("login");
      return;
    }
    if (!file || uploadingCanvasFile || isStreaming || humanizingId || isRemovingPlagiarism) return;
    setUploadingCanvasFile(true);
    setCanvasOpen(true);
    setSidebarOpen(false);
    setCanvasPlagiarismReport(null);
    setCanvasVerificationReport(null);
    setCanvasPlagiarismError(null);
    setCanvasDocxRewrittenMap(null);
    setCanvasDocxManualEdited(false);
    setCanvasPrePlagiarismSnapshot(null);
    setCanvasContent("");
    const cleanInitialTitle = file.name.replace(/\.[^.]+$/, "") || "Uploaded Manuscript";
    setCanvasTitle(cleanInitialTitle);
    setCanvasMsgId(null);
    setCanvasProgressLabel(
      `Extracting "${file.name}" (up to 100 pages — locking diagrams, tables & equations)...`
    );

    const controller = new AbortController();
    canvasWorkAbortRef.current = controller;

    try {
      const result = await extractFileUpTo100Pages(file, {
        isCanvas: true,
        signal: controller.signal,
        onProgress: (label, partialMarkdown) => {
          setCanvasProgressLabel(label);
          if (partialMarkdown) setCanvasContent(partialMarkdown);
        },
      });
      if (result.authRequired) {
        setAuthModalMode("login");
        return;
      }
      if (result.aborted) {
        return;
      }
      if (!result.ok || !result.text) {
        alert(result.error || "Could not extract text & figures from this document.");
        return;
      }
      const cleanTitle = result.name.replace(/\.[^.]+$/, "") || "Uploaded Manuscript";
      setCanvasTitle(cleanTitle);
      setCanvasMsgId(null);
      const canvasBody =
        result.isImage && result.imageDataUri
          ? `![${cleanTitle}](${result.imageDataUri})\n\n${result.text}`
          : result.text;
      setCanvasContent(canvasBody);

      const loadedSource = {
        file,
        name: result.name,
        kind: (result.fileKind || "other") as "docx" | "pdf" | "other",
        tableCount: result.tableCount,
        imageCount: result.imageCount,
        equationCount: result.equationCount,
        docxProseParagraphs: result.docxProseParagraphs,
        docxPreviewBlocks: result.docxPreviewBlocks,
        inlineXmlDisplayMap: result.inlineXmlDisplayMap,
      };
      setCanvasSourceFile(loadedSource);

      if (options?.autoRemovePlagiarism) {
        setUploadingCanvasFile(false);
        setCanvasProgressLabel(null);
        canvasWorkAbortRef.current = null;
        await handleRemovePlagiarismOnCanvas({
          content: canvasBody,
          title: cleanTitle,
          sourceFile: loadedSource,
        });
        return;
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== "AbortError") {
        alert("Failed to upload and parse document into Canvas.");
      }
    } finally {
      setUploadingCanvasFile(false);
      setCanvasProgressLabel(null);
      canvasWorkAbortRef.current = null;
    }
  };

  const handleRemovePlagiarismOnCanvas = async (override?: {
    content: string;
    title: string;
    sourceFile: typeof canvasSourceFile;
  }) => {
    if (!authUser) {
      setAuthModalMode("login");
      return;
    }
    if (!canUseChetak12) {
      setPricingModalOpen(true);
      return;
    }
    if (isStreaming || humanizingId || isRemovingPlagiarism) return;

    const targetContent = override ? override.content : canvasContent;
    const targetSource = override ? override.sourceFile : canvasSourceFile;
    if (!targetContent.trim()) return;

    const effectivePlagTier = modelTier.startsWith("chetak-1.2")
      ? modelTier
      : "chetak-1.2-medium";

    setCanvasPrePlagiarismSnapshot((prev) => (override || prev === null ? targetContent : prev));
    setCanvasPlagiarismReport(null);
    setCanvasVerificationReport(null);
    setCanvasPlagiarismError(null);
    const manualEdited = override ? false : canvasDocxManualEdited;
    setIsRemovingPlagiarism(true);

    const controller = new AbortController();
    canvasWorkAbortRef.current = controller;

    try {
      const isDocxLossless = Boolean(
        !manualEdited &&
          targetSource?.kind === "docx" &&
          targetSource.docxProseParagraphs &&
          targetSource.docxProseParagraphs.length > 0 &&
          targetSource.docxPreviewBlocks &&
          targetSource.docxPreviewBlocks.length > 0
      );

      let mode: "docx_lossless" | "pdf_vault" | "canvas_vault" = "canvas_vault";
      let proseItems: Array<{ id: string; text: string }> = [];
      let blocksForPreview: ParsedDocBlock[] = [];
      let tablesLocked = 0;
      let diagramsLocked = 0;
      let imagesLocked = 0;
      let equationsLocked = 0;
      let referencesLocked = 0;

      if (isDocxLossless && targetSource?.docxProseParagraphs && targetSource?.docxPreviewBlocks) {
        mode = "docx_lossless";
        proseItems = targetSource.docxProseParagraphs;
        blocksForPreview = targetSource.docxPreviewBlocks;
        tablesLocked = targetSource.tableCount;
        imagesLocked = targetSource.imageCount;
        equationsLocked = targetSource.equationCount;
        referencesLocked = blocksForPreview.filter(
          (b) => b.kind === "locked" && b.category === "references"
        ).length;
        diagramsLocked = blocksForPreview.filter(
          (b) => b.kind === "locked" && b.category === "diagram"
        ).length;
      } else {
        mode = targetSource?.kind === "pdf" ? "pdf_vault" : "canvas_vault";
        const parsed = parseDocumentBlocks(targetContent);
        blocksForPreview = parsed.blocks;
        proseItems = parsed.blocks
          .filter((b): b is { kind: "prose"; id: string; raw: string } => b.kind === "prose")
          .map((b) => ({ id: b.id, text: b.raw }));
        tablesLocked = parsed.stats.tables;
        diagramsLocked = parsed.stats.diagrams;
        imagesLocked = Math.max(parsed.stats.images, targetSource?.imageCount ?? 0);
        equationsLocked = parsed.stats.equations;
        referencesLocked = parsed.stats.references;
      }

      if (proseItems.length === 0) {
        alert("No eligible prose paragraphs found to rewrite — all sections are protected tables, diagrams, equations, or references.");
        return;
      }

      const activeSourcesMap: Record<string, string> = {};
      for (const src of canvasReferenceSources) {
        const sName = src.name.trim();
        const sText = src.text.trim();
        if (sName && sText) activeSourcesMap[sName] = sText;
      }
      const hasActiveSources = Object.keys(activeSourcesMap).length > 0;

      const batches = groupProseBlocksIntoBatches(proseItems, 650, 8);
      const xmlRewrittenMap: Record<string, string> = {};
      const displayRewrittenMap: Record<string, string> = {};
      const allAudits: BlockAuditResult[] = [];
      let totalSecondPass = 0;
      let totalThirdPass = 0;
      let totalFallbacks = 0;
      let totalSourceMatches = 0;
      let totalNeedsReview = 0;
      const allUncheckedBlockIds: string[] = [];
      const allSourceWarnings = new Set<string>();
      let succeededBatches = 0;
      let failedBatches = 0;
      let lastErrorMsg = "";

      let finalPreviewText = targetContent;
      let plagiarismJobToken: string | undefined;
      for (let b = 0; b < batches.length; b++) {
        if (controller.signal.aborted) break;
        const batch = batches[b];
        const batchTokenHints: Record<string, string> = {};
        if (isDocxLossless && targetSource?.inlineXmlDisplayMap) {
          const idsInBatch = new Set(batch.map((item) => item.id));
          for (const [k, v] of Object.entries(targetSource.inlineXmlDisplayMap)) {
            const sepIdx = k.indexOf(":");
            if (sepIdx > 0 && idsInBatch.has(k.slice(0, sepIdx)) && v) {
              batchTokenHints[k] = v;
            }
          }
        }
        const pct = Math.round((b / Math.max(1, batches.length)) * 100);
        setCanvasProgressLabel(
          `Chetak 1.2 deep re-authoring — Batch ${b + 1}/${batches.length} (${pct}%) • ${tablesLocked} tables & ${diagramsLocked + imagesLocked} diagrams locked…`
        );

        let res: Response | null = null;
        let data: Record<string, unknown> = {};
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 2500));
            if (controller.signal.aborted) break;
          }
          try {
            res = await fetch("/api/chetak/plagiarism", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              signal: controller.signal,
              body: JSON.stringify({
                blocks: batch,
                batchIndex: b,
                totalBatches: batches.length,
                jobToken: b > 0 ? plagiarismJobToken : undefined,
                model_tier: effectivePlagTier,
                strength: rewriteStrength,
                tokenHints: batchTokenHints,
                sources: hasActiveSources ? activeSourcesMap : undefined,
              }),
            });
            data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
            if (res.status < 500) break;
          } catch (err: unknown) {
            if ((err as { name?: string })?.name === "AbortError") {
              res = null;
              break;
            }
          }
        }

        if (controller.signal.aborted || !res) {
          if (controller.signal.aborted) break;
          failedBatches += 1;
          lastErrorMsg = "Could not reach the plagiarism engine (network error or timeout). Please try again.";
          for (const item of batch) {
            totalFallbacks += 1;
            xmlRewrittenMap[item.id] = item.text;
            displayRewrittenMap[item.id] = isDocxLossless
              ? replaceInlineXmlTokensForDisplay(item.id, item.text, targetSource?.inlineXmlDisplayMap)
              : item.text;
          }
          if (b === 0) break;
          continue;
        }

        if (res.status === 401 || data?.code === "AUTH_REQUIRED") {
          setAuthModalMode("login");
          return;
        }
        if (res.status === 403 || data?.code === "PLAN_UPGRADE_REQUIRED") {
          setPricingModalOpen(true);
          return;
        }
        if (res.status === 429 || data?.code === "USAGE_LIMIT_REACHED") {
          setUsageLimitModal(
            String(data?.error || "") || "Chetak usage limit reached. Please wait a moment or upgrade your plan."
          );
          break;
        }
        if (!res.ok) {
          failedBatches += 1;
          lastErrorMsg =
            String(data?.error || "").trim() ||
            `Plagiarism removal failed (HTTP ${res.status}). Please try again shortly.`;
          for (const item of batch) {
            totalFallbacks += 1;
            xmlRewrittenMap[item.id] = item.text;
            displayRewrittenMap[item.id] = isDocxLossless
              ? replaceInlineXmlTokensForDisplay(item.id, item.text, targetSource?.inlineXmlDisplayMap)
              : item.text;
          }
          if (b === 0) break;
          continue;
        }

        succeededBatches += 1;
        if (b === 0) {
          setCanvasDocxManualEdited(false);
        }
        if (b === 0 && typeof data?.jobToken === "string" && data.jobToken) {
          plagiarismJobToken = data.jobToken;
        }
        if (data?.usage) {
          setAuthUsage(data.usage as ChetakUsageInfo);
        }
        totalSecondPass += Number(data?.secondPassCount) || 0;
        totalThirdPass += Number(data?.thirdPassCount) || 0;
        totalFallbacks += Number(data?.fallbackOriginalCount) || 0;
        totalSourceMatches += Array.isArray(data?.sourceMatches) ? data.sourceMatches.length : 0;
        totalNeedsReview += Array.isArray(data?.needsReview) ? data.needsReview.length : 0;
        if (Array.isArray(data?.uncheckedBlockIds)) {
          for (const uid of data.uncheckedBlockIds) {
            if (typeof uid === "string" && uid) allUncheckedBlockIds.push(uid);
          }
        }
        if (Array.isArray(data?.warnings)) {
          for (const w of data.warnings) {
            if (typeof w === "string" && w.trim()) allSourceWarnings.add(w.trim());
          }
        }

        const batchMap = (data?.rewrittenMap || {}) as Record<string, string>;
        const batchAudits = Array.isArray(data?.blockAudits)
          ? (data.blockAudits as BlockAuditResult[])
          : [];
        allAudits.push(...batchAudits);

        for (const item of batch) {
          const rewritten = batchMap[item.id] || item.text;
          xmlRewrittenMap[item.id] = rewritten;
          displayRewrittenMap[item.id] = isDocxLossless
            ? replaceInlineXmlTokensForDisplay(item.id, rewritten, targetSource?.inlineXmlDisplayMap)
            : rewritten;
        }

        const updatedPreview = reassembleDocumentBlocks(blocksForPreview, displayRewrittenMap);
        finalPreviewText = updatedPreview;
        setCanvasContent(updatedPreview);
      }

      if (allAudits.length > 0) {
        if (isDocxLossless) {
          setCanvasDocxRewrittenMap(xmlRewrittenMap);
        }
        const report: PlagiarismAuditReport = {
          ...computeDocumentPlagiarismReport({
            mode,
            audits: allAudits,
            secondPassBlocks: totalSecondPass,
            thirdPassBlocks: totalThirdPass,
            fallbackOriginalBlocks: totalFallbacks,
            tablesLocked,
            diagramsLocked,
            imagesLocked,
            equationsLocked,
            referencesLocked,
          }),
          sourceMatchesCount: totalSourceMatches,
          needsReviewCount: totalNeedsReview,
        };
        setCanvasPlagiarismReport(report);
        const immediateVerification = analyzeDocumentAiAndPlagiarism({
          title: override ? override.title : canvasTitle,
          content: finalPreviewText,
          mode: "post_cleaning_audit",
          referenceSources: hasActiveSources ? activeSourcesMap : undefined,
          plagiarismReport: report,
          tableCountOverride: tablesLocked,
          imageCountOverride: diagramsLocked + imagesLocked,
          equationCountOverride: equationsLocked,
        });
        setCanvasVerificationReport(immediateVerification);
        // Asynchronously enrich AI % with forensic LLM check (non-blocking for user)
        void (async () => {
          try {
            const aRes = await fetch("/api/chetak/plagiarism/analyze", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({
                title: override ? override.title : canvasTitle,
                content: finalPreviewText,
                mode: "post_cleaning_audit",
                sources: hasActiveSources ? activeSourcesMap : undefined,
                plagiarismReport: report,
              }),
            });
            if (aRes.ok) {
              const aData = (await aRes.json().catch(() => null)) as { report?: ChetakVerificationReport } | null;
              if (aData?.report) {
                setCanvasVerificationReport({
                  ...aData.report,
                  documentStats: {
                    ...aData.report.documentStats,
                    tablesCount: Math.max(aData.report.documentStats.tablesCount, tablesLocked),
                    figuresCount: Math.max(aData.report.documentStats.figuresCount, diagramsLocked + imagesLocked),
                    equationsCount: Math.max(aData.report.documentStats.equationsCount, equationsLocked),
                  },
                });
              }
            }
          } catch {
            // Keep deterministic report already shown
          }
        })();
      }
      if (!controller.signal.aborted && succeededBatches === 0 && failedBatches > 0) {
        setCanvasPlagiarismError(
          lastErrorMsg || "Plagiarism removal failed. Please try again shortly."
        );
      } else if (!controller.signal.aborted) {
        const noticeParts: string[] = [];
        if (succeededBatches > 0 && failedBatches > 0) {
          noticeParts.push(
            `${failedBatches} of ${batches.length} section batch(es) could not be rewritten and were kept original for safety.${lastErrorMsg ? ` (${lastErrorMsg})` : ""}`
          );
        }
        if (allUncheckedBlockIds.length > 0) {
          const previewIds = allUncheckedBlockIds.slice(0, 8).join(", ");
          const suffix = allUncheckedBlockIds.length > 8 ? ", ..." : "";
          noticeParts.push(
            `${allUncheckedBlockIds.length} block(s) were not checked due to the 90s time limit and were kept original (${previewIds}${suffix}). Do not treat them as clean.`
          );
        }
        if (allSourceWarnings.size > 0) {
          noticeParts.push(Array.from(allSourceWarnings).join(" "));
        }
        if (noticeParts.length > 0) {
          setCanvasPlagiarismError(noticeParts.join(" "));
        }
      }
      refreshAuthStatus();
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setCanvasPlagiarismError(
          "Plagiarism removal was interrupted. Any completed sections are preserved in Canvas."
        );
      }
    } finally {
      setIsRemovingPlagiarism(false);
      setCanvasProgressLabel(null);
      canvasWorkAbortRef.current = null;
    }
  };

  const loadLogoDataUri = async (assetPath: string): Promise<string | null> => {
    if (assetPath in logoDataUriCacheRef.current) {
      return logoDataUriCacheRef.current[assetPath];
    }
    try {
      const res = await fetch(assetPath);
      if (!res.ok) {
        logoDataUriCacheRef.current[assetPath] = null;
        return null;
      }
      const blob = await res.blob();
      const dataUri = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
      logoDataUriCacheRef.current[assetPath] = dataUri;
      return dataUri;
    } catch {
      logoDataUriCacheRef.current[assetPath] = null;
      return null;
    }
  };

  const handleCheckAiAndPlagiarismOnCanvas = async () => {
    if (!authUser) {
      setAuthModalMode("login");
      return;
    }
    if (isStreaming || humanizingId || isRemovingPlagiarism || isCheckingAiPlagiarism) return;
    if (!canvasContent.trim()) return;

    setCanvasPlagiarismError(null);
    setIsCheckingAiPlagiarism(true);
    setCanvasProgressLabel("Chetak AI scanning document for AI content % & plagiarism similarity…");

    const activeSourcesMap: Record<string, string> = {};
    for (const src of canvasReferenceSources) {
      const sName = src.name.trim();
      const sText = src.text.trim();
      if (sName && sText) activeSourcesMap[sName] = sText;
    }
    const hasActiveSources = Object.keys(activeSourcesMap).length > 0;

    try {
      const res = await fetch("/api/chetak/plagiarism/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: canvasTitle || canvasSourceFile?.name || "Manuscript",
          content: canvasContent,
          mode: "standalone_check",
          sources: hasActiveSources ? activeSourcesMap : undefined,
        }),
      });
      if (res.status === 401) {
        setAuthModalMode("login");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        report?: ChetakVerificationReport;
        originalityReport?: OriginalityReport;
      };
      if (res.ok && data?.originalityReport) {
        setCanvasOriginalityReport(data.originalityReport);
      }
      if (res.ok && data?.report) {
        setCanvasVerificationReport({
          ...data.report,
          documentStats: {
            ...data.report.documentStats,
            tablesCount: Math.max(data.report.documentStats.tablesCount, canvasSourceFile?.tableCount ?? 0),
            figuresCount: Math.max(data.report.documentStats.figuresCount, canvasSourceFile?.imageCount ?? 0),
            equationsCount: Math.max(data.report.documentStats.equationsCount, canvasSourceFile?.equationCount ?? 0),
          },
        });
      } else {
        setCanvasVerificationReport(
          analyzeDocumentAiAndPlagiarism({
            title: canvasTitle || canvasSourceFile?.name || "Manuscript",
            content: canvasContent,
            mode: "standalone_check",
            referenceSources: hasActiveSources ? activeSourcesMap : undefined,
            tableCountOverride: canvasSourceFile?.tableCount ?? 0,
            imageCountOverride: canvasSourceFile?.imageCount ?? 0,
            equationCountOverride: canvasSourceFile?.equationCount ?? 0,
          })
        );
      }
    } catch {
      setCanvasVerificationReport(
        analyzeDocumentAiAndPlagiarism({
          title: canvasTitle || canvasSourceFile?.name || "Manuscript",
          content: canvasContent,
          mode: "standalone_check",
          referenceSources: hasActiveSources ? activeSourcesMap : undefined,
          tableCountOverride: canvasSourceFile?.tableCount ?? 0,
          imageCountOverride: canvasSourceFile?.imageCount ?? 0,
          equationCountOverride: canvasSourceFile?.equationCount ?? 0,
        })
      );
    } finally {
      setIsCheckingAiPlagiarism(false);
      setCanvasProgressLabel(null);
    }
  };

  const handleDownloadVerificationReport = async (reportOverride?: ChetakVerificationReport) => {
    const activeReport =
      reportOverride ||
      canvasVerificationReport ||
      analyzeDocumentAiAndPlagiarism({
        title: canvasTitle || canvasSourceFile?.name || "Manuscript",
        content: canvasContent,
        mode: canvasPlagiarismReport ? "post_cleaning_audit" : "standalone_check",
        plagiarismReport: canvasPlagiarismReport,
        tableCountOverride: canvasSourceFile?.tableCount ?? 0,
        imageCountOverride: canvasSourceFile?.imageCount ?? 0,
        equationCountOverride: canvasSourceFile?.equationCount ?? 0,
      });

    const [chetakLogoDataUri, anantaLogoDataUri] = await Promise.all([
      loadLogoDataUri("/chetak-logo.png"),
      loadLogoDataUri("/ananta-logo.jpg"),
    ]);

    const html = buildChetakVerificationReportHtml(
      activeReport,
      {
        chetakLogoDataUri,
        anantaLogoDataUri,
      },
      canvasOriginalityReport
    );

    const safeName =
      (activeReport.title || "Manuscript")
        .replace(/\.[^.]+$/, "")
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 60) || "Manuscript";

    const win = window.open("", "_blank", "width=980,height=820");
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      return;
    }

    // Fallback when popups are blocked: direct HTML report download with embedded logos & watermarks
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}_Chetak_AI_Plagiarism_Report.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCanvasExport = async (
    exportTitle: string,
    exportContent: string,
    fmt: "docx" | "pdf" | "tex" | "md"
  ) => {
    if (
      fmt === "docx" &&
      canvasSourceFile?.kind === "docx" &&
      canvasDocxRewrittenMap &&
      !canvasDocxManualEdited
    ) {
      setExportingFormat("docx");
      try {
        const safeName =
          (exportTitle || canvasSourceFile.name)
            .replace(/\.[^.]+$/, "")
            .replace(/[^a-zA-Z0-9_-]+/g, "_")
            .slice(0, 60) || "Manuscript";

        // Primary: Browser-Native Lossless .docx Patch (instant, zero Vercel 4.5 MB limit, byte-for-byte media/charts/tables!)
        if (canRunBrowserDocxEngine()) {
          const origBytes = new Uint8Array(await canvasSourceFile.file.arrayBuffer());
          const patched = await patchDocxBytesBrowser(origBytes, canvasDocxRewrittenMap);
          const blob = new Blob([patched.bytes.buffer as ArrayBuffer], {
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${safeName}_plagiarism_free.docx`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          return;
        }

        // Fallback: Server-side lossless patch (for small files on older browsers)
        const fd = new FormData();
        fd.append("file", canvasSourceFile.file);
        fd.append("rewrittenMap", JSON.stringify(canvasDocxRewrittenMap));
        fd.append("title", exportTitle || canvasSourceFile.name);
        const res = await fetch("/api/chetak/plagiarism/export-docx", {
          method: "POST",
          credentials: "include",
          body: fd,
        });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${safeName}_plagiarism_free.docx`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          return;
        }
      } catch {
        // Safe fallback to standard export below
      } finally {
        setExportingFormat(null);
      }
    }
    await triggerDocumentExport(exportTitle, exportContent, fmt);
  };

  const rasterizeMarkdownSvgsToPngs = async (
    markdown: string
  ): Promise<Array<{ index: number; pngBase64: string; width: number; height: number }>> => {
    const results: Array<{ index: number; pngBase64: string; width: number; height: number }> = [];
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    const svgBlocks: string[] = [];

    let i = 0;
    while (i < lines.length) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith("```")) {
        const lang = trimmed.slice(3).trim().toLowerCase();
        const buf: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        const joined = buf.join("\n").trim();
        if (lang === "svg" || (lang === "xml" && joined.startsWith("<svg"))) {
          svgBlocks.push(joined);
        }
        continue;
      }
      i++;
    }

    for (let idx = 0; idx < svgBlocks.length; idx++) {
      const raw = svgBlocks[idx];
      const start = raw.indexOf("<svg");
      const end = raw.lastIndexOf("</svg>");
      if (start === -1 || end === -1) continue;
      let svg = raw
        .slice(start, end + 6)
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/javascript\s*:/gi, "");

      if (!/\bxmlns=/.test(svg)) {
        svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      }

      let width = 760;
      let height = 400;
      const vbMatch = svg.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vbMatch) {
        width = Math.max(240, Math.round(Number(vbMatch[1]) || 760));
        height = Math.max(140, Math.round(Number(vbMatch[2]) || 400));
      }
      if (!/\bwidth=/.test(svg.slice(0, 220))) {
        svg = svg.replace("<svg", `<svg width="${width}" height="${height}"`);
      }

      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            try {
              const scale = 2; // 2x Retina crisp PNG
              const canvas = document.createElement("canvas");
              canvas.width = width * scale;
              canvas.height = height * scale;
              const ctx = canvas.getContext("2d");
              if (!ctx) {
                URL.revokeObjectURL(url);
                reject(new Error("No 2D context"));
                return;
              }
              ctx.fillStyle = "#FFFFFF";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.scale(scale, scale);
              ctx.drawImage(img, 0, 0, width, height);
              URL.revokeObjectURL(url);
              resolve(canvas.toDataURL("image/png"));
            } catch (err) {
              URL.revokeObjectURL(url);
              reject(err);
            }
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("SVG image load failed"));
          };
          img.src = url;
        });

        const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
        if (base64) {
          results.push({ index: idx, pngBase64: base64, width, height });
        }
      } catch {
        // fallback to server SVG embedding
      }
    }

    return results;
  };

  const triggerDocumentExport = async (title: string, content: string, format: ExportFormat) => {
    setExportingFormat(format);
    setOpenExportMenuId(null);
    const headingMatch = content.match(/^#{1,2}\s+(.+)$/m);
    const extractedTitle = headingMatch?.[1]
      ? headingMatch[1].replace(/[*_`]/g, "").replace(/\$[^$]*\$/g, "").trim()
      : "";
    const isGenericHeading = /^(abstract|introduction|keywords|references|nomenclature|conclusions?)$/i.test(
      extractedTitle
    );
    const isPromptTitle =
      !title ||
      title.includes("?") ||
      title.endsWith("…") ||
      /^(use this|make\s|write\s|draft\s|give\s|please\s|can you|help\s|explain\s|analyze\s|create\s|edit\s|revise\s|humanize\s)/i.test(
        title.trim()
      );
    const resolvedTitle =
      extractedTitle && !isGenericHeading
        ? extractedTitle.slice(0, 140)
        : isPromptTitle
        ? "Scientific_Manuscript"
        : title;
    try {
      const renderedImages =
        format === "docx" || format === "pdf"
          ? await rasterizeMarkdownSvgsToPngs(content)
          : [];

      if (format === "pdf") {
        // Generate print-ready HTML with rendered figures and open clean print-to-PDF window
        const res = await fetch("/api/chetak/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: resolvedTitle, content, format: "html", renderedImages }),
        });
        const html = await res.text();
        const win = window.open("", "_blank", "width=900,height=750");
        if (win) {
          win.document.open();
          win.document.write(html);
          win.document.close();
          setTimeout(() => {
            win.focus();
            win.print();
          }, 350);
        }
        return;
      }

      const res = await fetch("/api/chetak/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: resolvedTitle, content, format, renderedImages }),
      });

      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const safeName = resolvedTitle.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 60) || "Scientific_Manuscript";
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeName}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // ignore export failure
    } finally {
      setExportingFormat(null);
    }
  };

  const sendMessage = async (
    overridePrompt?: string,
    overrideMode?: ChatMode,
    options?: {
      modelTierOverride?: ChetakModelTier;
      skipDiagrams?: boolean;
      retryAttachmentText?: string;
      retryAttachmentName?: string;
      dropMsgIds?: string[];
    }
  ) => {
    if (!authUser) {
      setAuthModalMode("login");
      return;
    }
    let effectiveModelTier: ChetakModelTier = options?.modelTierOverride || modelTier;
    const rawPromptText = (overridePrompt !== undefined ? overridePrompt : input).trim();
    const hasAttachedFiles =
      Boolean(options?.retryAttachmentText || attachment) || researchFindings.length > 0;
    const promptText =
      rawPromptText || (hasAttachedFiles ? "Analyze the uploaded file in detail." : "");
    if (!promptText || isStreaming || !activeSession) return;

    const savedInputBeforeSend = overridePrompt === undefined ? input : null;
    const savedAttachmentBeforeSend =
      options?.retryAttachmentText === undefined ? attachment : null;

    let effectiveMode: ChatMode = overrideMode || mode;
    if (overrideMode) setMode(overrideMode);
    const dropSet = new Set(options?.dropMsgIds || []);

    const effectiveAttachmentName =
      options?.retryAttachmentName !== undefined ? options.retryAttachmentName : attachment?.name;
    const attachedText =
      options?.retryAttachmentText !== undefined ? options.retryAttachmentText : attachment?.content || "";
    const findingsBlock =
      researchFindings.length > 0
        ? researchFindings
            .map(
              (f, idx) =>
                `--- RESEARCH FINDINGS FILE ${idx + 1}: ${f.name} (${f.pages}p) ---\n${f.content}`
            )
            .join("\n\n")
        : "";
    const effectiveGroundingText = [attachedText, findingsBlock].filter(Boolean).join("\n\n");
    const effectiveAttachmentDisplay =
      effectiveAttachmentName ||
      (researchFindings.length > 0 ? `${researchFindings.length} findings file(s)` : undefined);

    const hasActiveSubscription = Boolean(
      authUsage?.allowsChetak12 ||
        authUser?.allowsChetak12 ||
        authUsage?.unlimited ||
        authUser?.unlimited
    );
    const isLargeDocEditCandidate =
      countReadableWords(effectiveGroundingText) > 2200 &&
      effectiveMode !== "find_journal" &&
      /\b(edit|revise|rewrite|improve|update|modify|polish|humanize|proofread|paraphrase|format|fix|expand|refine|change|add|remove|replace|correct|enhance|rework)\b/i.test(
        promptText
      );

    let smartRedirectSteps: AgentStepItem[] | undefined;
    if (
      effectiveMode === "general" &&
      !isLargeDocEditCandidate &&
      isResearchPaperOrReportRequest(promptText)
    ) {
      if (!hasActiveSubscription) {
        pendingResearchRedirectRef.current = {
          prompt: promptText,
          attachmentText: effectiveGroundingText,
          attachmentName: effectiveAttachmentDisplay,
        };
        setResearchSubModal(
          "Research papers and research reports are crafted on Canvas in Research AI using Chetak 1.2. Take a Pro (₹149) or Ultra (₹199) subscription to unlock automatic Research AI Canvas mode and Chetak 1.2."
        );
        return;
      }

      effectiveMode = "research";
      setMode("research");
      if (!effectiveModelTier.startsWith("chetak-1.2")) {
        effectiveModelTier = "chetak-1.2-medium";
        setModelTier("chetak-1.2-medium");
      }
      const selectedModelLabel =
        CHETAK_MODEL_OPTIONS.find((m) => m.id === effectiveModelTier)?.shortLabel || "Chetak 1.2 Med";
      showRedirectToast(`Switched to Research AI (Canvas) • ${selectedModelLabel} selected`);
      smartRedirectSteps = [
        {
          id: "smart_redirect",
          agent: "Smart Mode Router",
          status: "done",
          detail: `Redirected from General GPT → Research AI (Canvas) • Auto-selected ${selectedModelLabel}`,
        },
      ];
    }

    const currentSessionId = activeSession.id;
    const priorMessages = activeSession.messages
      .filter((m) => !dropSet.has(m.id) && !m.error && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));
    const primaryTopicText =
      priorMessages.find((m) => m.role === "user")?.content || promptText;

    const userMessage: MessageItem = {
      id: `msg-u-${Date.now()}`,
      role: "user",
      content: promptText,
      timestamp: new Date().toISOString(),
      attachmentName: effectiveAttachmentDisplay,
      mode: effectiveMode,
    };

    const assistantId = `msg-a-${Date.now() + 1}`;
    const placeholderAssistant: MessageItem = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: new Date().toISOString(),
      mode: effectiveMode,
      ...(smartRedirectSteps ? { agentSteps: smartRedirectSteps } : {}),
    };

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== currentSessionId) return s;
        const baseMessages = dropSet.size > 0 ? s.messages.filter((m) => !dropSet.has(m.id)) : s.messages;
        return {
          ...s,
          mode: effectiveMode,
          title: baseMessages.length === 0 ? promptText.slice(0, 44) + (promptText.length > 44 ? "…" : "") : s.title,
          updatedAt: new Date().toISOString(),
          messages: [...baseMessages, userMessage, placeholderAssistant],
        };
      })
    );

    setInput("");
    setAttachment(null);
    setResearchFindings([]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const verifyWithLocalSymPy = async (finalText: string) => {
      if (!finalText || (!finalText.includes("$") && !finalText.includes("\\[") && !finalText.includes("="))) {
        return;
      }
      try {
        const vRes = await fetch("/api/chetak/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: finalText }),
        });
        if (!vRes.ok) return;
        const audit = (await vRes.json()) as MathVerificationBadge;
        if (audit.total_equations_detected > 0) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId ? { ...m, mathAudit: audit } : m
                    ),
                  }
                : s
            )
          );
        }
      } catch {
        // SymPy verification is best-effort if local port 8000 is stopped
      }
    };

    let accumulated = "";
    let partRateLimited = false;
    try {
      const waitWithAbort = (ms: number) =>
        new Promise<void>((resolve) => {
          if (controller.signal.aborted) {
            resolve();
            return;
          }
          const t = setTimeout(() => {
            controller.signal.removeEventListener("abort", onAbort);
            resolve();
          }, ms);
          const onAbort = () => {
            clearTimeout(t);
            resolve();
          };
          controller.signal.addEventListener("abort", onAbort, { once: true });
        });

      let pendingStreamText: string | null = null;
      let streamRafId: number | null = null;
      let streamTimerId: ReturnType<typeof setTimeout> | null = null;
      let lastStreamFlushMs = 0;

      const applyAssistantText = (nextText: string) => {
        if (canvasMsgIdRef.current === assistantId) {
          setCanvasContent(nextText);
          const hMatch = nextText.match(/^#\s+(.+)$/m);
          const hTitle = hMatch?.[1]?.replace(/[*_`]/g, "").trim();
          if (
            hTitle &&
            hTitle.length > 4 &&
            !/^(abstract|introduction|keywords|references|nomenclature)$/i.test(hTitle)
          ) {
            setCanvasTitle(hTitle.slice(0, 72));
          }
        }
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, content: nextText, error: false } : m
                  ),
                }
              : s
          )
        );
        // Pin smoothly to bottom only if user is already near the bottom (never yank when scrolling up)
        const scroller = chatScrollContainerRef.current;
        if (scroller) {
          const distFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
          if (distFromBottom < 140) {
            scroller.scrollTop = scroller.scrollHeight;
          }
        }
      };

      const flushAssistantText = () => {
        if (streamRafId !== null) {
          cancelAnimationFrame(streamRafId);
          streamRafId = null;
        }
        if (streamTimerId !== null) {
          clearTimeout(streamTimerId);
          streamTimerId = null;
        }
        if (pendingStreamText !== null) {
          const txt = pendingStreamText;
          pendingStreamText = null;
          lastStreamFlushMs = performance.now();
          applyAssistantText(txt);
        }
      };

      const updateAssistantText = (nextText: string) => {
        pendingStreamText = nextText;
        const now = performance.now();
        const elapsed = now - lastStreamFlushMs;
        if (elapsed >= 36 && streamRafId === null) {
          streamRafId = requestAnimationFrame(() => {
            streamRafId = null;
            if (pendingStreamText !== null) {
              const txt = pendingStreamText;
              pendingStreamText = null;
              lastStreamFlushMs = performance.now();
              applyAssistantText(txt);
            }
          });
        } else if (streamTimerId === null) {
          const waitMs = Math.max(12, 36 - elapsed);
          streamTimerId = setTimeout(() => {
            streamTimerId = null;
            if (streamRafId === null) {
              streamRafId = requestAnimationFrame(() => {
                streamRafId = null;
                if (pendingStreamText !== null) {
                  const txt = pendingStreamText;
                  pendingStreamText = null;
                  lastStreamFlushMs = performance.now();
                  applyAssistantText(txt);
                }
              });
            }
          }, waitMs);
        }
      };

      const readSseStream = async (
        body: ReadableStream<Uint8Array>,
        onDelta: (delta: string) => void,
        onEvent?: (parsed: Record<string, unknown>) => void
      ) => {
        const reader = body.getReader();
        const decoder = new TextDecoder("utf-8");
        let sseBuffer = "";
        const processSseLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) return;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === "[DONE]") return;
          try {
            const parsed = JSON.parse(dataStr) as Record<string, unknown>;
            if (parsed?.chetak_event) {
              onEvent?.(parsed);
              return;
            }
            const choices = parsed?.choices as Array<{ delta?: { content?: string } }> | undefined;
            const delta = choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              onDelta(delta);
            }
          } catch {
            // ignore partial SSE JSON
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split("\n");
          sseBuffer = lines.pop() || "";
          for (const rawLine of lines) {
            processSseLine(rawLine);
          }
        }
        sseBuffer += decoder.decode();
        if (sseBuffer.trim()) {
          for (const tailLine of sseBuffer.split("\n")) {
            processSseLine(tailLine);
          }
        }
        flushAssistantText();
      };

      if (controller.signal.aborted) {
        return;
      }

      // Full Uploaded Paper Chunked Edit Path (up to 100 pages, preserving embedded figures)
      const isLargeDocEdit =
        countReadableWords(effectiveGroundingText) > 2200 &&
        effectiveMode !== "find_journal" &&
        /\b(edit|revise|rewrite|improve|update|modify|polish|humanize|proofread|paraphrase|format|fix|expand|refine|change|add|remove|replace|correct|enhance|rework)\b/i.test(
          promptText
        );

      if (isLargeDocEdit) {
        const docTitle =
          effectiveAttachmentDisplay?.replace(/\.[^.]+$/, "") || "Edited Manuscript";
        setCanvasOpen(true);
        setSidebarOpen(false);
        setCanvasTitle(docTitle);
        setCanvasMsgId(assistantId);
        setCanvasContent("");

        const { text: strippedDoc, imageMap } = stripImagesForLlm(effectiveGroundingText);
        const chunks = splitDocumentIntoChunks(strippedDoc, 1500);
        const editedParts: string[] = [];

        for (let c = 0; c < chunks.length; c++) {
          if (controller.signal.aborted) break;
          setCanvasProgressLabel(
            `Editing Section ${c + 1} of ${chunks.length} (preserving all figures, tables & equations)...`
          );
          const expectedTokens = getTokensInChunk(chunks[c]);
          const chunkRes = await fetch("/api/chetak/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            signal: controller.signal,
            body: JSON.stringify({
              messages: [{ role: "user", content: chunks[c] }],
              mode: "research",
              model_tier: effectiveModelTier,
              temperature: 0.25,
              max_tokens: 16384,
              stream: true,
              verify_math: false,
              humanize: humanizeEnabled,
              is_continuation: c > 0,
              primary_topic: primaryTopicText,
              edit_chunk_info: {
                chunkIndex: c + 1,
                totalChunks: chunks.length,
                editInstruction: promptText,
              },
            }),
          });

          if (!chunkRes.ok || !chunkRes.body) {
            if (chunkRes.status === 429) {
              const errJson = await chunkRes.json().catch(() => ({}));
              setUsageLimitModal(
                errJson?.error || "Chetak usage limit reached. Please wait a moment and try again."
              );
              break;
            }
            editedParts.push(restoreImagesFromLlm(chunks[c], imageMap, expectedTokens));
            accumulated = editedParts.join("\n\n");
            updateAssistantText(accumulated);
            continue;
          }

          let chunkAccumulated = "";
          await readSseStream(
            chunkRes.body,
            (delta) => {
              chunkAccumulated += delta;
              const liveCombined = [
                ...editedParts,
                restoreImagesFromLlm(chunkAccumulated, imageMap, expectedTokens),
              ].join("\n\n");
              accumulated = liveCombined;
              updateAssistantText(liveCombined);
            },
            (parsed) => {
              if (parsed?.chetak_event === "usage_update" && parsed?.usage) {
                setAuthUsage(parsed.usage as ChetakUsageInfo);
              }
            }
          );

          const finalChunk = restoreImagesFromLlm(
            chunkAccumulated.trim() || chunks[c],
            imageMap,
            expectedTokens
          );
          editedParts.push(finalChunk);
          accumulated = editedParts.join("\n\n");
          updateAssistantText(accumulated);
        }

        if (editedParts.length < chunks.length && !controller.signal.aborted) {
          const remaining = chunks
            .slice(editedParts.length)
            .map((cText) => restoreImagesFromLlm(cText, imageMap, getTokensInChunk(cText)));
          accumulated = [...editedParts, ...remaining].join("\n\n");
          updateAssistantText(accumulated);
        }
        setCanvasProgressLabel(null);
        return;
      }

      // Standard SSE + Multi-Part Full Paper Path (1 to 100 pages)
      // Auto-retry once on cold-start 5xx gateway errors so first-load requests never fail unnecessarily
      let response = await fetch("/api/chetak/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal: controller.signal,
        body: JSON.stringify({
          messages: [...priorMessages, { role: "user", content: promptText }],
          mode: effectiveMode,
          model_tier: effectiveModelTier,
          temperature: effectiveMode === "research" ? 0.25 : 0.35,
          max_tokens: 16384,
          stream: true,
          grounding_context: effectiveGroundingText,
          primary_topic: primaryTopicText,
          verify_math: true,
          humanize: humanizeEnabled,
          skip_diagrams: Boolean(options?.skipDiagrams),
        }),
      });

      if (response.status >= 500 && response.status < 600 && !controller.signal.aborted) {
        await waitWithAbort(2000);
        if (!controller.signal.aborted) {
          response = await fetch("/api/chetak/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            signal: controller.signal,
            body: JSON.stringify({
              messages: [...priorMessages, { role: "user", content: promptText }],
              mode: effectiveMode,
              model_tier: effectiveModelTier,
              temperature: effectiveMode === "research" ? 0.25 : 0.35,
              max_tokens: 16384,
              stream: true,
              grounding_context: effectiveGroundingText,
              primary_topic: primaryTopicText,
              verify_math: true,
              humanize: humanizeEnabled,
              skip_diagrams: Boolean(options?.skipDiagrams),
            }),
          });
        }
      }

      if (!response.ok || !response.body) {
        const errJson = await response.json().catch(() => ({}));
        if (response.status === 401 || errJson?.code === "AUTH_REQUIRED") {
          if (savedInputBeforeSend !== null) setInput(savedInputBeforeSend);
          if (savedAttachmentBeforeSend) setAttachment(savedAttachmentBeforeSend);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.filter(
                      (m) => m.id !== userMessage.id && m.id !== assistantId
                    ),
                  }
                : s
            )
          );
          setAuthModalMode("login");
          setIsStreaming(false);
          return;
        }
        if (response.status === 403 || errJson?.code === "PLAN_UPGRADE_REQUIRED") {
          if (savedInputBeforeSend !== null) setInput(savedInputBeforeSend);
          if (savedAttachmentBeforeSend) setAttachment(savedAttachmentBeforeSend);
          if (errJson?.code === "RESEARCH_SUBSCRIPTION_REQUIRED") {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === currentSessionId
                  ? {
                      ...s,
                      messages: s.messages.filter(
                        (m) => m.id !== userMessage.id && m.id !== assistantId
                      ),
                    }
                  : s
              )
            );
            pendingResearchRedirectRef.current = {
              prompt: promptText,
              attachmentText: effectiveGroundingText,
              attachmentName: effectiveAttachmentDisplay,
            };
            setResearchSubModal(
              errJson?.error ||
                "Research papers and research reports are crafted on Canvas in Research AI using Chetak 1.2. Take a Pro (₹149) or Ultra (₹199) subscription to unlock this feature."
            );
            refreshAuthStatus();
            setIsStreaming(false);
            return;
          }
          const upgradeMsg =
            errJson?.error ||
            "Chetak 1.2 requires a Pro (₹149) or Ultra (₹199) plan. Upgrade to unlock Chetak 1.2.";
          setPricingModalOpen(true);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId ? { ...m, content: upgradeMsg, error: true } : m
                    ),
                  }
                : s
            )
          );
          setIsStreaming(false);
          return;
        }
        if (response.status === 429 || errJson?.code === "USAGE_LIMIT_REACHED") {
          if (savedInputBeforeSend !== null) setInput(savedInputBeforeSend);
          if (savedAttachmentBeforeSend) setAttachment(savedAttachmentBeforeSend);
          const limitMsg = errJson?.error || "Chetak usage limit reached. Please wait a moment and try again.";
          setUsageLimitModal(limitMsg);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId ? { ...m, content: limitMsg, error: true } : m
                    ),
                  }
                : s
            )
          );
          setIsStreaming(false);
          return;
        }
        const errMessage =
          errJson.detail ||
          errJson.error ||
          "Chetak AI is temporarily busy. Please try again shortly.";

        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, content: errMessage, error: true } : m
                  ),
                }
              : s
          )
        );
        setIsStreaming(false);
        return;
      }

      let pendingManuscriptPlan: {
        parts: ManuscriptPartSpec[];
        sources: SourceItem[];
        title: string;
      } | null = null;

      const handleSseEvent = (parsed: Record<string, unknown>) => {
        if (parsed?.chetak_event === "mode_redirect") {
          const nextMode = parsed.mode === "research" ? "research" : null;
          const nextTierRaw = typeof parsed.model_tier === "string" ? parsed.model_tier : null;
          const validTier = nextTierRaw
            ? CHETAK_MODEL_OPTIONS.find((m) => m.id === nextTierRaw)?.id || null
            : null;
          if (nextMode) setMode(nextMode);
          if (validTier) setModelTier(validTier);
          const label = validTier
            ? CHETAK_MODEL_OPTIONS.find((m) => m.id === validTier)?.shortLabel || validTier
            : "Chetak 1.2";
          if (nextMode === "research") {
            showRedirectToast(`Switched to Research AI (Canvas) • ${label} selected`);
          }
          return;
        }

        if (parsed?.chetak_event === "agent_step" && parsed?.step) {
          const step = parsed.step as AgentStepItem;
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) => {
                      if (m.id !== assistantId) return m;
                      const existing = m.agentSteps || [];
                      const idxFound = existing.findIndex((st) => st.id === step.id);
                      const nextSteps =
                        idxFound >= 0
                          ? existing.map((st, k) => (k === idxFound ? step : st))
                          : [...existing, step];
                      return { ...m, agentSteps: nextSteps };
                    }),
                  }
                : s
            )
          );
          return;
        }

        if (parsed?.chetak_event === "request_research_data") {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId ? { ...m, showDataUploader: true } : m
                    ),
                  }
                : s
            )
          );
          return;
        }

        if (parsed?.chetak_event === "manuscript_plan" && Array.isArray(parsed?.parts)) {
          const parts = parsed.parts as ManuscriptPartSpec[];
          const planTitle = String(
            parsed?.title || primaryTopicText.slice(0, 72) || "Chetak Scientific Manuscript"
          );
          const planSources = Array.isArray(parsed?.sources) ? (parsed.sources as SourceItem[]) : [];
          pendingManuscriptPlan = { parts, sources: planSources, title: planTitle };
          setCanvasOpen(true);
          setSidebarOpen(false);
          setCanvasMsgId(assistantId);
          setCanvasTitle(planTitle);
          setCanvasContent("");
          if (parts.length > 1) {
            setCanvasProgressLabel(
              `Drafting Part 1 of ${parts.length}: ${parts[0]?.title || "Manuscript"}...`
            );
          }
          return;
        }

        if (parsed?.chetak_event === "usage_limit") {
          partRateLimited = true;
          if (accumulated.trim().length > 0) {
            // Preserve the drafted manuscript cleanly instead of turning it into an error box
            return;
          }
          const limitMsg =
            String(parsed?.message || "") ||
            "Chetak usage limit reached. Please wait a moment and try again.";
          // Upstream AI engines throttled — not the user's credits. Show inline notice, never the limit popup.
          const isProviderBusy = parsed?.reason === "provider_busy";
          if (!isProviderBusy) setUsageLimitModal(limitMsg);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId ? { ...m, content: limitMsg, error: true } : m
                    ),
                  }
                : s
            )
          );
          return;
        }

        if (parsed?.chetak_event === "usage_update" && parsed?.usage) {
          setAuthUsage(parsed.usage as ChetakUsageInfo);
          return;
        }

        if (parsed?.chetak_event === "diagram_gate") {
          const gateMsg =
            String(parsed?.message || "") ||
            "Scientific images, diagrams, and graphs require Chetak 1.2. Switch to Chetak 1.2, upgrade to Chetak 1.2 Membership, or continue without diagrams.";
          pendingDiagramRequestRef.current = {
            prompt: promptText,
            mode: effectiveMode,
            attachmentText: effectiveGroundingText,
            attachmentName: effectiveAttachmentDisplay,
            userMsgId: userMessage.id,
            assistantMsgId: assistantId,
          };
          setDiagramGateModal(gateMsg);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId
                        ? {
                            ...m,
                            content:
                              "**Chetak 1.2 Required for Scientific Diagrams & Graphs** — Choose an option in the popup to switch to **Chetak 1.2**, get **Chetak 1.2 Membership**, or continue without diagrams.",
                          }
                        : m
                    ),
                  }
                : s
            )
          );
          return;
        }

        if (parsed?.chetak_event === "open_canvas") {
          setCanvasOpen(true);
          setSidebarOpen(false);
          setCanvasTitle(String(parsed?.title || promptText.slice(0, 72) || "Chetak Scientific Paper"));
          setCanvasMsgId(assistantId);
          setCanvasContent("");
          return;
        }

        if (parsed?.chetak_event === "sources" && Array.isArray(parsed?.sources)) {
          const liveSources = parsed.sources as SourceItem[];
          setSessions((prev) =>
            prev.map((s) =>
              s.id === currentSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId ? { ...m, sources: liveSources } : m
                    ),
                  }
                : s
            )
          );
        }
      };

      await readSseStream(
        response.body,
        (delta) => {
          accumulated += delta;
          updateAssistantText(accumulated);
        },
        handleSseEvent
      );
      flushAssistantText();

      // Sequential multi-part drafting for full papers & theses (Parts 2..N, up to 100 pages)
      const planSnapshot = pendingManuscriptPlan as {
        parts: ManuscriptPartSpec[];
        sources: SourceItem[];
        title: string;
      } | null;
      if (planSnapshot && planSnapshot.parts.length > 1 && !controller.signal.aborted) {
        for (let k = 1; k < planSnapshot.parts.length; k++) {
          if (controller.signal.aborted) break;
          const part = planSnapshot.parts[k];
          setCanvasProgressLabel(
            `Drafting Part ${part.partIndex} of ${part.totalParts}: ${part.title}...`
          );

          // Cooldown between multi-part requests to avoid upstream burst rate limits
          await waitWithAbort(3000);
          if (controller.signal.aborted) break;

          if (accumulated.trim().length > 0 && !accumulated.endsWith("\n\n")) {
            accumulated += accumulated.endsWith("\n") ? "\n" : "\n\n";
            updateAssistantText(accumulated);
          }

          const prefixBeforePart = accumulated;
          let partCompleted = false;
          let hitRateLimit = false;

          // Exponential backoff: free upstream engines throttle per-minute, so give them time to renew
          const retryDelaysMs = [6000, 12000, 20000, 30000];
          for (let attempt = 0; attempt <= retryDelaysMs.length && !partCompleted; attempt++) {
            if (controller.signal.aborted) break;
            if (attempt > 0) {
              const delayMs = retryDelaysMs[attempt - 1];
              setCanvasProgressLabel(
                `AI engines busy — retrying Part ${part.partIndex} of ${part.totalParts} in ${Math.round(delayMs / 1000)}s (attempt ${attempt + 1}/${retryDelaysMs.length + 1})...`
              );
              await waitWithAbort(delayMs);
              if (controller.signal.aborted) break;
              setCanvasProgressLabel(
                `Drafting Part ${part.partIndex} of ${part.totalParts}: ${part.title}...`
              );
            }

            partRateLimited = false;
            try {
              // Provide the LLM with the headings already written + tail context so it continues
              // cleanly from the exact next section instead of repeating Title/Abstract/Introduction.
              const alreadyDraftedHeadings = prefixBeforePart
                .split("\n")
                .map((l) => l.trim())
                .filter((l) => /^#{1,3}\s+/.test(l))
                .slice(0, 20)
                .join("\n");
              const draftedTail = prefixBeforePart.slice(-600).trim();
              const continuationContext = [
                "ALREADY DRAFTED SECTIONS (DO NOT REPEAT ANY OF THESE):",
                alreadyDraftedHeadings || "(Title, Abstract, Nomenclature, and 1. Introduction already written)",
                draftedTail ? `\n[End of previous section]\n...${draftedTail}` : "",
              ]
                .filter(Boolean)
                .join("\n");
              const continuationUserPrompt = `Write ONLY Part ${part.partIndex} of ${part.totalParts}: ${part.title} for the manuscript on "${primaryTopicText || promptText.slice(0, 140)}". STRICT RULES: (1) Do NOT repeat Title, Authors, Keywords, Abstract, Nomenclature, Section 1 / I. Introduction, or ANY already-drafted section listed above. (2) Start your VERY FIRST LINE immediately with the Markdown heading for ${part.title}. (3) Preserve all exact numbers, equations, and SI units from the attached findings without altering them.`;

              const contRes = await fetch("/api/chetak/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                signal: controller.signal,
                body: JSON.stringify({
                  messages: [
                    { role: "user", content: `Research manuscript topic: ${primaryTopicText || promptText.slice(0, 280)}` },
                    { role: "assistant", content: continuationContext },
                    { role: "user", content: continuationUserPrompt },
                  ],
                  mode: effectiveMode,
                  model_tier: effectiveModelTier,
                  temperature: 0.25,
                  max_tokens: 16384,
                  stream: true,
                  grounding_context: effectiveGroundingText,
                  primary_topic: primaryTopicText,
                  verify_math: false,
                  humanize: humanizeEnabled,
                  skip_diagrams: Boolean(options?.skipDiagrams),
                  is_continuation: true,
                  part_info: part,
                  verified_sources: planSnapshot.sources,
                }),
              });

              if (contRes.status === 429) {
                hitRateLimit = true;
                continue;
              }

              if (!contRes.ok || !contRes.body) {
                break;
              }

              let partRaw = "";
              await readSseStream(
                contRes.body,
                (delta) => {
                  partRaw += delta;
                  const cleanedPart = stripDuplicateContinuationPreamble(
                    partRaw,
                    true,
                    prefixBeforePart,
                    part.partIndex
                  );
                  accumulated = prefixBeforePart + cleanedPart;
                  updateAssistantText(accumulated);
                },
                handleSseEvent
              );

              if (partRateLimited && partRaw.trim().length === 0) {
                hitRateLimit = true;
                continue;
              }

              const finalCleanedPart = stripDuplicateContinuationPreamble(
                partRaw,
                false,
                prefixBeforePart,
                part.partIndex
              );
              if (finalCleanedPart.trim().length > 0) {
                accumulated = prefixBeforePart + finalCleanedPart;
                updateAssistantText(accumulated);
                flushAssistantText();
                partCompleted = true;
              } else if (partRaw.trim().length > 0 && attempt < retryDelaysMs.length) {
                // Model only echoed already-written sections; retry cleanly to obtain the requested new section
                accumulated = prefixBeforePart;
                updateAssistantText(accumulated);
                flushAssistantText();
                continue;
              } else {
                partCompleted = true;
              }
            } catch (contErr: unknown) {
              if (contErr instanceof Error && contErr.name === "AbortError") break;
              break;
            }
          }

          if (!partCompleted && !controller.signal.aborted) {
            if (hitRateLimit) {
              accumulated += `\n\n> *[Remaining sections paused due to temporary rate limit. All sections drafted above are saved in Canvas.]*\n\n`;
              updateAssistantText(accumulated);
              break;
            }
            accumulated += `\n\n> *[Note: Part ${part.partIndex} (${part.title}) could not finish due to temporary upstream load. Earlier sections are preserved above.]*\n\n`;
            updateAssistantText(accumulated);
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        // User stopped stream manually
      } else if (accumulated.trim().length > 0) {
        const preservedNotice = `${accumulated}\n\n> *[Stream interrupted before final section completed. Content generated so far is preserved above.]*`;
        setCanvasMsgId((currentCanvasMsg) => {
          if (currentCanvasMsg === assistantId) {
            setCanvasContent(preservedNotice);
          }
          return currentCanvasMsg;
        });
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, content: preservedNotice } : m
                  ),
                }
              : s
          )
        );
      } else {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId
                      ? {
                          ...m,
                          content:
                            "Connection interrupted while streaming from Chetak AI. Please try sending your message again.",
                          error: true,
                        }
                      : m
                  ),
                }
              : s
          )
        );
      }
    } finally {
      setIsStreaming(false);
      setCanvasProgressLabel(null);
      abortRef.current = null;
      refreshAuthStatus();
    }
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    canvasWorkAbortRef.current?.abort();
    setCanvasProgressLabel(null);
    setIsStreaming(false);
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const openMessageInCanvas = (msg: MessageItem) => {
    const headingMatch = msg.content.match(/^#{1,3}\s+(.+)$/m);
    const derivedTitle = headingMatch?.[1]
      ? headingMatch[1].replace(/[*_`]/g, "").trim().slice(0, 72)
      : activeSession?.title || "Chetak Scientific Document";
    setCanvasOpen(true);
    setSidebarOpen(false);
    setCanvasTitle(derivedTitle);
    setCanvasMsgId(msg.id);
    setCanvasContent(msg.content);
  };

  const handleHumanizeContent = async (targetId: string, sourceText: string, updateCanvasOnly = false) => {
    if (!sourceText.trim() || humanizingId || isStreaming) return;
    setHumanizingId(targetId);
    const controller = new AbortController();
    canvasWorkAbortRef.current = controller;

    try {
      const { text: strippedText, imageMap } = stripImagesForLlm(sourceText);
      const chunks = splitDocumentIntoChunks(strippedText, 1400);
      const totalChunks = chunks.length;
      const humanizedParts: string[] = [];
      let succeededChunks = 0;
      let hitLimitOrAborted = false;

      for (let i = 0; i < totalChunks; i++) {
        if (controller.signal.aborted) {
          hitLimitOrAborted = true;
          break;
        }
        const chunkText = chunks[i];
        const expectedTokens = getTokensInChunk(chunkText);

        if (totalChunks > 1 || updateCanvasOnly) {
          setCanvasProgressLabel(
            totalChunks > 1
              ? `Humanizing Section ${i + 1} of ${totalChunks} (preserving figures, tables & equations)...`
              : "Humanizing manuscript (preserving figures, tables & equations)..."
          );
        }

        const res = await fetch("/api/chetak/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          signal: controller.signal,
          body: JSON.stringify({
            messages: [{ role: "user", content: chunkText }],
            mode: "research",
            model_tier: modelTier,
            stream: false,
            max_tokens: 16384,
            humanize: true,
            is_humanize_request: true,
            is_continuation: i > 0,
            edit_chunk_info: {
              chunkIndex: i + 1,
              totalChunks,
              editInstruction:
                "Humanize this section for natural peer-reviewed academic style. Preserve all headings, LaTeX math, tables, quantitative numbers, citations, and [[CHETAK_FIGURE_N]] image tokens verbatim.",
              preserveTokens: expectedTokens,
            },
          }),
        });

        if (res.status === 429) {
          hitLimitOrAborted = true;
          const err = await res.json().catch(() => ({}));
          setUsageLimitModal(err?.error || "Chetak usage limit reached. Please wait a moment and try again.");
          break;
        }
        if (!res.ok) {
          humanizedParts.push(restoreImagesFromLlm(chunkText, imageMap, expectedTokens));
          continue;
        }
        const data = await res.json();
        const rawRewritten = String(data?.choices?.[0]?.message?.content || "").trim();
        if (rawRewritten) succeededChunks += 1;
        const restored = restoreImagesFromLlm(rawRewritten || chunkText, imageMap, expectedTokens);
        humanizedParts.push(restored);

        const progressDoc = [
          ...humanizedParts,
          ...chunks.slice(i + 1).map((c) => restoreImagesFromLlm(c, imageMap, getTokensInChunk(c))),
        ].join("\n\n");

        if (updateCanvasOnly || canvasMsgId === targetId) {
          setCanvasContent(progressDoc);
        }
      }

      if (succeededChunks === 0 && !hitLimitOrAborted) {
        alert("Humanizer is temporarily unavailable right now. Your original text is unchanged — please try again shortly.");
        return;
      }
      if (humanizedParts.length === 0) return;
      const finalDoc = [
        ...humanizedParts,
        ...chunks.slice(humanizedParts.length).map((c) => restoreImagesFromLlm(c, imageMap, getTokensInChunk(c))),
      ].join("\n\n");

      if (updateCanvasOnly || canvasMsgId === targetId) {
        setCanvasContent(finalDoc);
      }
      if (!updateCanvasOnly && activeSession) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === targetId ? { ...m, content: finalDoc } : m
                  ),
                }
              : s
          )
        );
      }
      refreshAuthStatus();
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== "AbortError") {
        // ignore transient abort
      }
    } finally {
      setHumanizingId(null);
      setCanvasProgressLabel(null);
      canvasWorkAbortRef.current = null;
    }
  };

  const handleRegenerate = (assistantMsgIndex: number) => {
    if (!activeSession || isStreaming) return;
    const prevUser = activeSession.messages[assistantMsgIndex - 1];
    if (!prevUser || prevUser.role !== "user") return;
    const promptToRetry = prevUser.content;
    const modeToRetry = prevUser.mode || mode;
    const dropMsgIds = activeSession.messages.slice(assistantMsgIndex - 1).map((m) => m.id);
    sendMessage(promptToRetry, modeToRetry, { dropMsgIds });
  };

  const exportFullConversation = (format: ExportFormat) => {
    if (!activeSession || activeSession.messages.length === 0) return;
    const assistantOutputs = activeSession.messages
      .filter((m) => m.role === "assistant" && m.content.trim().length > 0 && !(m.error && m.content.length < 400))
      .map((m) => m.content.trim());
    const compiled =
      assistantOutputs.length > 0
        ? assistantOutputs.join("\n\n---\n\n")
        : activeSession.messages.map((m) => m.content.trim()).join("\n\n---\n\n");
    triggerDocumentExport(activeSession.title || "Scientific Manuscript", compiled, format);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#070B14] border-r border-slate-800/90 text-slate-200 select-none">
      {/* Smoothly Integrated Chetak Logo Header */}
      <div className="p-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <Link href="/chetak" className="flex items-center gap-2 group">
          <img
            src="/chetak-logo.png"
            alt="Chetak AI"
            className="h-8 w-auto object-contain drop-shadow-[0_0_12px_rgba(56,189,248,0.35)] transition-transform group-hover:scale-[1.02]"
          />
        </Link>
        <button
          type="button"
          onClick={() => {
            setSidebarOpen(false);
            setMobileSidebarOpen(false);
          }}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition"
          title="Collapse sidebar"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* New Chat Button */}
      <div className="p-3">
        <button
          type="button"
          onClick={handleNewChat}
          className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-200 font-medium text-sm transition shadow-sm"
        >
          <span className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-sky-400" />
            New Chat
          </span>
          <span className="text-[10px] font-mono text-sky-400/80 px-1.5 py-0.5 rounded bg-sky-950/80">
            1.1
          </span>
        </button>
      </div>

      {/* Chat History List */}
      <div className="flex-1 overflow-y-auto px-2.5 space-y-1">
        <div className="px-2 py-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-500">
          Conversations
        </div>
        {sessions.map((sess) => {
          const isActive = sess.id === activeSession?.id;
          return (
            <div
              key={sess.id}
              onClick={() => {
                setActiveSessionId(sess.id);
                setMode(sess.mode || "general");
                setMobileSidebarOpen(false);
              }}
              className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm cursor-pointer transition ${
                isActive
                  ? "bg-slate-800/90 text-white border border-slate-700/80"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 shrink-0 text-sky-400/70" />
                <span className="truncate">{sess.title}</span>
              </div>
              <button
                type="button"
                onClick={(e) => handleDeleteSession(sess.id, e)}
                className="opacity-100 md:opacity-0 md:group-hover:opacity-100 p-1.5 md:p-1 rounded hover:bg-rose-500/20 hover:text-rose-300 transition shrink-0"
                title="Delete chat"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Live Account & Personal Quota + Website Navigation */}
      <div className="p-3 border-t border-slate-800/80 space-y-2.5 bg-[#060911]">
        {!(authUsage?.unlimited || authUser?.unlimited) && (
          <button
            type="button"
            onClick={() => {
              setPricingModalOpen(true);
              setMobileSidebarOpen(false);
            }}
            className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-sky-500/20 via-violet-500/20 to-sky-500/20 hover:from-sky-500/30 hover:to-violet-500/30 border border-sky-500/40 text-sky-100 text-xs font-semibold flex items-center justify-between gap-2 transition"
          >
            <span className="flex items-center gap-1.5">
              <Crown className="w-3.5 h-3.5 text-amber-300" />
              <span>
                {authUsage?.plan === "ultra" || authUser?.plan === "ultra"
                  ? "Ultra Plan Active"
                  : authUsage?.plan === "pro" || authUser?.plan === "pro"
                  ? "Pro Plan • Upgrade"
                  : "Upgrade Plan"}
              </span>
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900/90 text-sky-300 border border-sky-500/30">
              ₹149+
            </span>
          </button>
        )}
        {authUser ? (
          <button
            type="button"
            onClick={() => {
              setAuthModalMode("account");
              setMobileSidebarOpen(false);
            }}
            className="w-full p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800 hover:border-sky-500/40 transition text-left space-y-1.5"
          >
            <div className="flex items-center gap-2.5">
              {authUser.avatar ? (
                <img src={authUser.avatar} alt={authUser.name} className="w-7 h-7 rounded-full object-cover shrink-0 border border-sky-500/40" />
              ) : (
                <div className="w-7 h-7 rounded-full bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-xs font-bold text-sky-300 shrink-0">
                  {authUser.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">{authUser.name}</div>
                <div className="text-[10px] font-mono text-sky-300 truncate">
                  {authUsage?.unlimited || authUser.unlimited
                    ? "∞ Unlimited"
                    : `${authUsage?.used ?? 0}/${authUsage?.limit ?? authUser.dailyLimit} today`}
                </div>
              </div>
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAuthModalMode("login");
              setMobileSidebarOpen(false);
            }}
            className="w-full py-2.5 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-200 text-xs font-semibold flex items-center justify-center gap-2 transition"
          >
            <LogIn className="w-3.5 h-3.5 text-sky-400" />
            Sign In / Google Login
          </button>
        )}

        <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  health.online ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-sky-400 shadow-[0_0_8px_#38bdf8]"
                }`}
              />
              <span className="text-xs font-semibold text-slate-200">
                Chetak AI Active
              </span>
            </div>
            <button
              type="button"
              onClick={checkHealth}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition"
              title="Refresh status"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? "animate-spin" : ""}`} />
            </button>
          </div>
          {neuralActive && (
            <div className="mt-1.5 pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[10px]">
              <span className="flex items-center gap-1.5 text-emerald-300 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
                Neural Intelligence: Active
              </span>
              {neuralVersion && (
                <span className="font-mono text-slate-400">{neuralVersion}</span>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-xs">
          {isChetakSubdomain ? (
            <a
              href="https://anantalabsindia.org/"
              className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Main Site
            </a>
          ) : (
            <Link
              href="/"
              className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Main Site
            </Link>
          )}
          <Link
            href="/research"
            className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition"
          >
            <BookOpen className="w-3.5 h-3.5 text-sky-400" />
            Research Hub
          </Link>
        </div>
      </div>
    </div>
  );

  return (
    <div
      style={{ height: viewportBox.height, top: `${viewportBox.top}px` }}
      className="fixed left-0 right-0 flex w-full overflow-hidden bg-[#0B1120] text-slate-100 touch-manipulation"
    >
      {/* Desktop Sidebar */}
      {sidebarOpen && <aside className="hidden md:block w-72 shrink-0 h-full">{renderSidebarContent()}</aside>}

      {/* Mobile Drawer Sidebar */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="w-[82vw] max-w-72 h-full shadow-2xl">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileSidebarOpen(false)}
          />
        </div>
      )}

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative overflow-hidden">
        {/* Top Bar */}
        <header
          className={`h-14 shrink-0 px-3 sm:px-4 border-b border-slate-800/80 bg-[#0B1120]/95 backdrop-blur-md z-30 gap-2 flex items-center justify-between ${
            canvasOpen ? "" : "xl:grid xl:grid-cols-[1fr_auto_1fr]"
          }`}
        >
          {/* Left Zone: Sidebar Controls + Logo + Model Switcher + Tutorial */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 xl:justify-self-start">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden h-8 w-8 flex items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 active:bg-slate-700 transition shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden md:flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0"
                title="Open sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <img
              src="/chetak-logo.png"
              alt="Chetak AI"
              className={`h-5 sm:h-6 w-auto shrink-0 object-contain ${sidebarOpen ? "hidden" : "hidden sm:block"}`}
            />

            {/* Chetak Model Selector Dropdown (100% Chetak Branding) */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setModelMenuOpen((prev) => !prev)}
                className="h-8 whitespace-nowrap flex items-center gap-1 sm:gap-1.5 px-2.5 rounded-lg bg-slate-900/95 hover:bg-slate-800 border border-slate-700/80 hover:border-sky-500/50 text-[11px] sm:text-xs transition max-w-[140px] sm:max-w-none"
                title="Switch Chetak AI Model"
              >
                <span className="font-semibold text-white truncate">
                  {CHETAK_MODEL_OPTIONS.find((m) => m.id === modelTier)?.shortLabel || "Chetak 1.1"}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 text-sky-400 shrink-0 transition-transform ${modelMenuOpen ? "rotate-180" : ""}`} />
              </button>

              {modelMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setModelMenuOpen(false)} />
                  <div className="absolute left-0 top-10 z-40 w-[min(16.5rem,calc(100vw-1.5rem))] p-1.5 rounded-xl bg-[#0D1528] border border-slate-700/90 shadow-2xl space-y-1">
                    {SHOW_CHETAK_GO_IN_UI && (
                      <>
                        <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                          Chetak GO
                        </div>
                        {CHETAK_MODEL_OPTIONS.filter((m) => m.group === "go").map((opt) => {
                          const active = modelTier === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setModelTier(opt.id);
                                setModelMenuOpen(false);
                              }}
                              className={`w-full text-left px-2.5 py-2 rounded-lg transition flex items-start justify-between gap-2 ${
                                active
                                  ? "bg-emerald-500/20 border border-emerald-500/40 text-white"
                                  : "hover:bg-slate-800/80 text-slate-200 border border-transparent"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold flex items-center gap-1.5">
                                  <span>{opt.label}</span>
                                  {opt.tierBadge && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[9px] font-mono text-emerald-300">
                                      {opt.tierBadge}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{opt.description}</div>
                              </div>
                              {active && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />}
                            </button>
                          );
                        })}
                      </>
                    )}

                    <div className={`${SHOW_CHETAK_GO_IN_UI ? "pt-1 border-t border-slate-800 " : ""}px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-400`}>
                      Chetak 1.1
                    </div>
                    {CHETAK_MODEL_OPTIONS.filter((m) => m.group === "1.1").map((opt) => {
                      const active = modelTier === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setModelTier(opt.id);
                            setModelMenuOpen(false);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg transition flex items-start justify-between gap-2 ${
                            active
                              ? "bg-sky-500/20 border border-sky-500/40 text-white"
                              : "hover:bg-slate-800/80 text-slate-200 border border-transparent"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold flex items-center gap-1.5">
                              <span>{opt.label}</span>
                              {opt.tierBadge && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-[9px] font-mono text-sky-300">
                                  {opt.tierBadge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{opt.description}</div>
                          </div>
                          {active && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />}
                        </button>
                      );
                    })}

                    <div className="pt-1 border-t border-slate-800 px-2.5 py-1 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-sky-400">
                      <span>Chetak 1.2</span>
                      {!(authUsage?.allowsChetak12 || authUser?.allowsChetak12 || authUsage?.unlimited || authUser?.unlimited) && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[9px] text-amber-300">
                          PRO / ULTRA
                        </span>
                      )}
                    </div>
                    {CHETAK_MODEL_OPTIONS.filter((m) => m.group === "1.2").map((opt) => {
                      const active = modelTier === opt.id;
                      const unlocked = Boolean(
                        authUsage?.allowsChetak12 ||
                          authUser?.allowsChetak12 ||
                          authUsage?.unlimited ||
                          authUser?.unlimited
                      );
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setModelMenuOpen(false);
                            if (!unlocked) {
                              setPricingModalOpen(true);
                              return;
                            }
                            setModelTier(opt.id);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg transition flex items-start justify-between gap-2 ${
                            active
                              ? "bg-sky-500/20 border border-sky-500/40 text-white"
                              : "hover:bg-slate-800/80 text-slate-200 border border-transparent"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold flex items-center gap-1.5">
                              <span>{opt.label}</span>
                              {opt.tierBadge && (
                                <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-[9px] font-mono text-violet-300">
                                  {opt.tierBadge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{opt.description}</div>
                          </div>
                          {!unlocked ? (
                            <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            active && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <span className="hidden sm:block w-px h-4 bg-slate-800 shrink-0" />

            <button
              type="button"
              onClick={() => {
                setTutorialIsWelcome(false);
                setTutorialOpen(true);
              }}
              className="h-8 whitespace-nowrap flex items-center gap-1.5 px-2.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/22 border border-emerald-500/35 text-xs font-medium text-emerald-200 transition shrink-0"
              title="Watch Chetak AI Video Tutorial"
            >
              <PlayCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className={canvasOpen ? "hidden 2xl:inline" : "hidden sm:inline"}>
                {canvasOpen ? "Tutorial" : "Chetak Tutorial"}
              </span>
            </button>
          </div>

          {/* Center Zone: Mode Selector Pills (mathematically centered when Canvas is closed) */}
          <div
            className={`${
              canvasOpen ? "hidden" : "hidden xl:flex"
            } h-9 items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-800 shrink-0 xl:justify-self-center`}
          >
            {MODE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`h-7 whitespace-nowrap flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium transition ${
                    active
                      ? "bg-sky-500/20 text-sky-200 border border-sky-500/40 shadow-xs"
                      : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Right Zone: Quick Export Group + Canvas Toggle + Account / Sign In + Mobile New Chat */}
          <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 xl:justify-self-end">
            {activeSession && activeSession.messages.length > 0 && (
              <div className="hidden 2xl:inline-flex items-center h-8 p-0.5 rounded-lg bg-slate-900/90 border border-slate-800 gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => exportFullConversation("docx")}
                  className="h-7 flex items-center gap-1.5 px-2 rounded-md hover:bg-slate-800 text-xs text-slate-200 transition"
                  title="Export entire conversation as Word (.docx)"
                >
                  <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>.docx</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportFullConversation("pdf")}
                  className="h-7 flex items-center gap-1.5 px-2 rounded-md hover:bg-slate-800 text-xs text-slate-200 transition"
                  title="Save entire conversation as PDF"
                >
                  <Printer className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>PDF</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setCanvasOpen((prev) => {
                  const next = !prev;
                  if (next) setSidebarOpen(false);
                  return next;
                });
              }}
              className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-medium transition shrink-0 ${
                canvasOpen
                  ? "bg-sky-500/20 border-sky-500/50 text-sky-200"
                  : "bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-300"
              }`}
              title="Toggle Scientific Paper Canvas"
            >
              <PanelRightOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className={canvasOpen ? "hidden 2xl:inline" : "hidden sm:inline"}>Canvas</span>
            </button>

            <span className="hidden sm:block w-px h-4 bg-slate-800 shrink-0" />

            <button
              type="button"
              onClick={() => setAuthModalMode(authUser ? "account" : "login")}
              className="h-8 flex items-center gap-2 px-2 sm:px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 hover:border-sky-500/40 text-xs text-slate-200 transition shrink-0"
              title={authUser ? `${authUser.name} — Account & Quota` : "Sign In / Google Login"}
            >
              {authUser ? (
                <>
                  <span className="w-5 h-5 rounded-full bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-[10px] font-bold text-sky-300 shrink-0">
                    {authUser.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className={`${canvasOpen ? "hidden 2xl:inline" : "hidden sm:inline"} max-w-[105px] truncate font-medium`}>
                    {authUser.name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-mono text-sky-300 whitespace-nowrap leading-none">
                    {authUsage?.unlimited || authUser.unlimited ? (
                      <>
                        <span className="sm:hidden">∞</span>
                        <span className="hidden sm:inline">∞</span>
                      </>
                    ) : (
                      `${authUsage?.used ?? 0}/${authUsage?.limit ?? authUser.dailyLimit}`
                    )}
                  </span>
                </>
              ) : (
                <>
                  <LogIn className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className={canvasOpen ? "hidden 2xl:inline" : "hidden sm:inline"}>Sign In</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              className="md:hidden h-8 w-8 flex items-center justify-center rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 transition shrink-0"
              title="New Chat"
              aria-label="New Chat"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Secondary / Mobile / Split-Canvas Mode Bar */}
        <div
          className={`${
            canvasOpen ? "flex" : "flex xl:hidden"
          } items-center gap-1.5 px-3 py-2 border-b border-slate-800/60 overflow-x-auto bg-[#090E1B] shrink-0`}
        >
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  active
                    ? "bg-sky-500/20 text-sky-200 border border-sky-500/40"
                    : "text-slate-400 bg-slate-900/70 border border-slate-800"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Messages Canvas */}
        <main ref={chatScrollContainerRef} className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-6">
          {!activeSession || activeSession.messages.length === 0 ? (
            <div className="max-w-3xl mx-auto min-h-full flex flex-col items-center justify-center py-6 sm:py-10 text-center">
              {/* Smooth Blended Logo Hero */}
              <div className="relative mb-4 sm:mb-5">
                <div className="absolute -inset-6 rounded-full bg-sky-500/15 blur-2xl pointer-events-none" />
                <img
                  src="/chetak-logo.png"
                  alt="Chetak AI by Ananta Labs India"
                  className="relative h-12 sm:h-20 w-auto object-contain mx-auto drop-shadow-[0_0_24px_rgba(56,189,248,0.35)]"
                />
              </div>

              <p className="text-slate-300 text-base sm:text-lg font-medium max-w-xl px-2">
                How can Chetak help you today?
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-400 max-w-lg px-2">
                {mode === "find_journal" ? (
                  <>
                    Upload your manuscript (<span className="text-sky-300">.pdf, .docx, .txt</span>) or paste your abstract to discover subject-matching <span className="text-slate-200">peer-reviewed journals (Q1–Q4 &amp; Open-Access)</span> and <span className="text-slate-200">international conferences</span>.
                  </>
                ) : mode === "research" ? (
                  <>
                    <span className="text-sky-300 font-medium">Research AI Paper Architect</span> — Tell me your topic and I will ask tailored requirement questions, then draft your complete <span className="text-slate-200">Springer-format scientific paper</span> live in the <span className="text-sky-300">Manuscript Canvas</span>.
                  </>
                ) : (
                  <>
                    Powered by <span className="text-sky-300 font-medium">Chetak AI</span> (Ananta Labs India) — pure scientific &amp; technical answers, built-in <span className="text-violet-300">Academic Humanizer</span>, document upload, and publication-ready <span className="text-slate-200">.docx, .pdf, .tex, .csv, .md</span> exports.
                  </>
                )}
              </p>

              {/* Dedicated Find Journal Paper Upload Drop Card */}
              {mode === "find_journal" && (
                <div className="mt-6 w-full max-w-xl p-5 rounded-2xl bg-slate-900/85 border border-dashed border-sky-500/45 text-center space-y-3 shadow-lg">
                  <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center mx-auto text-sky-300">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">Upload Your Research Paper</div>
                    <p className="text-xs text-slate-400 mt-1">
                      Supports PDF, Word (.docx), LaTeX (.tex), or plain text. Chetak analyzes your manuscript and matches relevant journals (Q1–Q4) &amp; conferences.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={extractingFile}
                      className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition shadow-sm disabled:opacity-50"
                    >
                      {extractingFile ? "Reading Manuscript…" : "Choose Paper (.pdf / .docx)"}
                    </button>
                    {attachment && (
                      <button
                        type="button"
                        onClick={() =>
                          sendMessage(
                            "Analyze this uploaded manuscript and find all subject-matching peer-reviewed journals (Q1, Q2, Q3, Q4 & Open-Access) and international conferences with submission guidance.",
                            "find_journal"
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition shadow-sm"
                      >
                        Find Matching Journals &amp; Conferences →
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="max-w-3xl mx-auto py-4 sm:py-6 space-y-5 sm:space-y-6">
              {activeSession.messages.map((msg, idx) => {
                const isUser = msg.role === "user";
                return (
                  <div
                    key={msg.id}
                    className={`flex gap-2.5 sm:gap-4 ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    {!isUser && (
                      <div className="hidden sm:flex w-8 h-8 rounded-xl bg-slate-900 border border-sky-500/30 items-center justify-center shrink-0 mt-1 shadow-[0_0_12px_rgba(56,189,248,0.18)]">
                        <span className="font-bold text-sm bg-gradient-to-tr from-sky-400 to-white bg-clip-text text-transparent">
                          C
                        </span>
                      </div>
                    )}

                    <div className={`min-w-0 ${isUser ? "max-w-[90%] sm:max-w-[78%]" : "flex-1 w-full"}`}>
                      {isUser ? (
                        <div className="flex flex-col items-end gap-1">
                          <div
                            data-allow-copy="true"
                            className="px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-2xl rounded-tr-sm bg-slate-800/95 border border-slate-700/80 text-slate-100 text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-sm select-text"
                          >
                            {msg.attachmentName && (
                              <div className="mb-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/30 text-xs text-sky-300 font-mono">
                                <Paperclip className="w-3 h-3" />
                                {msg.attachmentName}
                              </div>
                            )}
                            <div>{msg.content}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] text-slate-400 hover:text-white hover:bg-slate-800/80 transition"
                            title="Copy your prompt"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-200">Chetak AI</span>
                              {msg.mode && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-[10px] font-mono uppercase text-sky-400">
                                  {msg.mode.replace("_", " & ")}
                                </span>
                              )}
                              {msg.mathAudit && msg.mathAudit.total_equations_detected > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                                  SymPy Audited: {msg.mathAudit.mathematically_correct_count ?? msg.mathAudit.valid_syntax_count}/{msg.mathAudit.total_equations_detected} eqs
                                </span>
                              )}
                            </div>

                            {msg.content && !(msg.error && msg.content.length < 400) && (
                              <button
                                type="button"
                                onClick={() => openMessageInCanvas(msg)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] border transition ${
                                  canvasOpen && canvasMsgId === msg.id
                                    ? "text-emerald-200 bg-emerald-500/20 border-emerald-400/50"
                                    : "text-emerald-300 hover:text-white bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/25"
                                }`}
                                title="Open this output in Manuscript Canvas"
                              >
                                <PanelRightOpen className="w-3 h-3" />
                                <span>{canvasOpen && canvasMsgId === msg.id ? "In Canvas" : "Open in Canvas"}</span>
                              </button>
                            )}
                          </div>

                          {/* Live Multi-Agent Pipeline Status (hidden for Chetak GO — runs silently in backend for max speed) */}
                          {msg.agentSteps && msg.agentSteps.length > 0 && !msg.agentSteps.some((st) => st.id.startsWith("go_")) && (
                            <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800/90 space-y-1.5">
                              <div className="flex items-center justify-between text-[11px] font-mono text-sky-300/90">
                                <span className="flex items-center gap-1.5 font-semibold">
                                  <Globe className="w-3.5 h-3.5 text-sky-400" />
                                  Chetak AI Multi-Agent Research Pipeline
                                </span>
                                {msg.sources && msg.sources.length > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] text-sky-300">
                                    {msg.sources.length} live sources
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                {msg.agentSteps.map((st) => (
                                  <div
                                    key={st.id}
                                    className="flex items-start gap-2 px-2 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/70 text-[11px]"
                                  >
                                    {st.status === "running" ? (
                                      <span className="w-2 h-2 mt-1 rounded-full bg-sky-400 animate-pulse shrink-0" />
                                    ) : st.status === "done" ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 text-emerald-400 shrink-0" />
                                    ) : (
                                      <span className="w-2 h-2 mt-1 rounded-full bg-slate-600 shrink-0" />
                                    )}
                                    <div className="min-w-0">
                                      <div className="font-semibold text-slate-200 leading-tight">{st.agent}</div>
                                      <div className="text-slate-400 truncate leading-tight mt-0.5">{st.detail}</div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Verified Live Sources Pills */}
                          {msg.sources && msg.sources.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {msg.sources.map((src) => (
                                <a
                                  key={src.id}
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 max-w-full sm:max-w-[260px] px-2.5 py-1 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 hover:border-sky-500/50 text-[11px] text-slate-300 hover:text-sky-200 transition"
                                  title={`${src.title}${src.venue ? ` — ${src.venue}` : ""}${src.year ? ` (${src.year})` : ""}`}
                                >
                                  <span className="px-1 py-0.5 rounded bg-sky-500/20 text-sky-300 font-mono text-[10px] font-bold shrink-0">
                                    {src.id}
                                  </span>
                                  <span className="truncate">{src.title}</span>
                                  <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
                                </a>
                              ))}
                            </div>
                          )}

                          {msg.error && msg.content.length < 400 ? (
                            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5">
                              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                              <div className="space-y-1">
                                <div className="font-medium">Chetak AI Engine Unavailable</div>
                                <div className="text-xs text-rose-200/90 font-mono">{msg.content}</div>
                              </div>
                            </div>
                          ) : msg.content ? (
                            <div className="space-y-3">
                              <div data-allow-copy="true" className="select-text">
                                <ChetakMarkdown content={msg.content} />
                              </div>

                              {msg.showDataUploader && (!isStreaming || idx < activeSession.messages.length - 1) && (
                                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <Upload className="w-4 h-4 text-emerald-400 shrink-0" />
                                      <span className="text-xs font-semibold text-emerald-200">
                                        Upload Your Real Research Findings / Experimental Data
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => findingsInputRef.current?.click()}
                                      disabled={extractingFindings}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-medium text-emerald-100 transition disabled:opacity-50"
                                    >
                                      <Upload className={`w-3.5 h-3.5 ${extractingFindings ? "animate-pulse" : ""}`} />
                                      <span>
                                        {extractingFindings ? "Reading files…" : "Upload Findings (.csv, .docx, .pdf)"}
                                      </span>
                                    </button>
                                  </div>
                                  <p className="text-[11px] text-slate-300 leading-relaxed">
                                    <strong>Zero Fake Data Policy:</strong> Chetak AI drafts strictly from your real readings, datasets, and verified literature — it never fabricates synthetic experimental numbers.
                                  </p>
                                  {researchFindings.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                      {researchFindings.map((f, fIdx) => (
                                        <span
                                          key={`${f.name}-${fIdx}`}
                                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/30 text-[11px] text-emerald-100"
                                        >
                                          <FileText className="w-3 h-3 text-emerald-300 shrink-0" />
                                          <span className="truncate max-w-[180px]">{f.name}</span>
                                          <span className="text-emerald-300/80">({f.pages}p)</span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setResearchFindings((prev) => prev.filter((_, k) => k !== fIdx))
                                            }
                                            className="p-0.5 rounded hover:bg-emerald-500/30"
                                            title="Remove file"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 py-2 text-sm text-sky-300">
                              <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                              <span>Chetak AI is thinking…</span>
                            </div>
                          )}

                          {/* Per-Message Actions & Multi-Format Document Export */}
                          {!(msg.error && msg.content.length < 400) && msg.content && (!isStreaming || idx < activeSession.messages.length - 1) && (
                            <div className="pt-1 flex flex-wrap items-center gap-1.5 relative">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg.id, msg.content)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800/80 transition"
                              >
                                {copiedId === msg.id ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                    <span className="text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleRegenerate(idx)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800/80 transition"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>Regenerate</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleHumanizeContent(msg.id, msg.content, false)}
                                disabled={humanizingId === msg.id}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-violet-300 hover:text-white bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/25 transition disabled:opacity-50"
                                title="Humanize this response with Chetak Academic Humanizer"
                              >
                                <Wand2 className={`w-3.5 h-3.5 ${humanizingId === msg.id ? "animate-spin" : ""}`} />
                                <span>{humanizingId === msg.id ? "Humanizing…" : "Humanize"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => openMessageInCanvas(msg)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs border transition ${
                                  canvasOpen && canvasMsgId === msg.id
                                    ? "text-emerald-200 bg-emerald-500/20 border-emerald-400/50"
                                    : "text-emerald-300 hover:text-white bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/25"
                                }`}
                                title="Open in interactive Manuscript Canvas"
                              >
                                <PanelRightOpen className="w-3.5 h-3.5" />
                                <span>{canvasOpen && canvasMsgId === msg.id ? "In Canvas" : "Open in Canvas"}</span>
                              </button>

                              {/* Document Generator Dropdown */}
                              <div className="relative">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenExportMenuId(openExportMenuId === msg.id ? null : msg.id)
                                  }
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-sky-300 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 transition"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>
                                    {exportingFormat ? `Generating .${exportingFormat}…` : "Download Document"}
                                  </span>
                                </button>

                                {openExportMenuId === msg.id && (
                                  <>
                                    <div
                                      className="fixed inset-0 z-20"
                                      onClick={() => setOpenExportMenuId(null)}
                                    />
                                    <div className="absolute left-0 bottom-10 z-30 w-56 max-w-[calc(100vw-2rem)] p-1.5 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl space-y-0.5">
                                    {(
                                      [
                                        { fmt: "docx", label: "Word Document (.docx)", icon: FileText },
                                        { fmt: "pdf", label: "Print / Save PDF (.pdf)", icon: Printer },
                                        { fmt: "tex", label: "LaTeX Paper (.tex)", icon: FileCode2 },
                                        { fmt: "csv", label: "Excel Spreadsheet (.csv)", icon: FileSpreadsheet },
                                        { fmt: "md", label: "Markdown (.md)", icon: FileText },
                                        { fmt: "txt", label: "Plain Text (.txt)", icon: FileText },
                                        { fmt: "json", label: "Structured JSON (.json)", icon: FileCode2 },
                                      ] as Array<{
                                        fmt: ExportFormat;
                                        label: string;
                                        icon: React.ComponentType<{ className?: string }>;
                                      }>
                                    ).map((item) => {
                                      const FIcon = item.icon;
                                      return (
                                        <button
                                          key={item.fmt}
                                          type="button"
                                          onClick={() =>
                                            triggerDocumentExport(
                                              activeSession.title || "Chetak_Document",
                                              msg.content,
                                              item.fmt
                                            )
                                          }
                                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-sky-500/20 hover:text-white transition text-left"
                                        >
                                          <FIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                          <span>{item.label}</span>
                                        </button>
                                      );
                                    })}
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
          )}
        </main>

        {/* Bottom Floating ChatGPT-Style Prompt Composer */}
        <footer
          className={`shrink-0 px-2.5 sm:px-6 bg-gradient-to-t from-[#0B1120] via-[#0B1120] to-transparent ${
            isKeyboardOpen
              ? "pt-1.5 pb-1.5"
              : "pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4"
          }`}
        >
          <div className="max-w-3xl mx-auto">
            {authChecked && !authUser && (
              <div className="mb-2 px-3.5 py-2.5 rounded-xl bg-sky-500/12 border border-sky-500/35 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-100">
                <div className="flex items-center gap-2 min-w-0">
                  <Lock className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="leading-snug">
                    <strong>Sign in required</strong> — Log in to unlock <strong>free unlimited Chetak GO</strong> + plan credits
                    (Free: 20/day • Pro: 100/3 hrs • Ultra: 220/1.5 hrs).
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setAuthModalMode("login")}
                  className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs shrink-0 transition"
                >
                  Sign In / Google
                </button>
              </div>
            )}
            {(attachment || researchFindings.length > 0) && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {attachment && (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-xs text-sky-200 max-w-full">
                    {attachment.preview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={attachment.preview}
                        alt={attachment.name}
                        className="w-8 h-8 rounded-md object-cover border border-sky-500/40 shrink-0"
                      />
                    ) : (
                      <Paperclip className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <span className="font-mono truncate max-w-[180px] sm:max-w-[260px]">{attachment.name}</span>
                    {attachment.meta && <span className="text-sky-300/80 text-[10px]">({attachment.meta})</span>}
                    <button
                      type="button"
                      onClick={() => setAttachment(null)}
                      className="p-0.5 rounded hover:bg-sky-500/30 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {researchFindings.map((f, fIdx) => (
                  <div
                    key={`${f.name}-chip-${fIdx}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 max-w-full"
                  >
                    <Upload className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-mono truncate max-w-[160px]">{f.name}</span>
                    <span className="text-emerald-300/80 text-[10px]">({f.pages}p findings)</span>
                    <button
                      type="button"
                      onClick={() => setResearchFindings((prev) => prev.filter((_, k) => k !== fIdx))}
                      className="p-0.5 rounded hover:bg-emerald-500/30 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="relative flex items-end gap-1.5 sm:gap-2 p-1.5 sm:p-2 rounded-2xl bg-slate-900/95 border border-slate-700/80 focus-within:border-sky-500/60 shadow-xl transition">
              <input
                ref={findingsInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.csv,.tsv,.txt,.md,.json,.tex,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,image/*"
                onChange={handleResearchFindingsUpload}
                className="hidden"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.md,.csv,.json,.py,.ts,.tsx,.js,.tex,.html,.xml,.log,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,image/*"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={extractingFile}
                className="inline-flex items-center gap-1.5 px-2.5 py-2.5 rounded-xl text-slate-300 hover:text-sky-300 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 transition shrink-0 disabled:opacity-50 text-xs font-medium"
                title="Upload PDF, Word (.docx), LaTeX, research paper, or image (PNG / JPG / WEBP)"
              >
                <Paperclip className={`w-4 h-4 text-sky-400 ${extractingFile ? "animate-pulse" : ""}`} />
                <span className={canvasOpen ? "hidden" : "hidden sm:inline"}>{extractingFile ? "Reading…" : "Upload"}</span>
              </button>

              <button
                type="button"
                onClick={() => setHumanizeEnabled((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2.5 py-2.5 rounded-xl border text-xs font-medium transition shrink-0 ${
                  humanizeEnabled
                    ? "bg-violet-500/20 border-violet-500/45 text-violet-200"
                    : "bg-slate-800/50 border-slate-700/70 text-slate-400 hover:text-slate-200"
                }`}
                title="Toggle Chetak Academic Humanizer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span className={canvasOpen ? "hidden" : "hidden sm:inline"}>Humanizer</span>
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onFocus={() => {
                  if (typeof window !== "undefined" && window.innerWidth < 768) {
                    setTimeout(() => {
                      window.scrollTo(0, 0);
                      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
                    }, 120);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder={
                  mode === "find_journal"
                    ? "Upload your paper above or paste your title & abstract to find matching journals & conferences…"
                    : mode === "research"
                    ? "Describe your paper topic (I'll ask requirement questions, then write your full Springer paper in Canvas)…"
                    : "Message Chetak AI… (ask anything, upload PDF/DOCX, or request any word count)"
                }
                className="flex-1 min-w-0 bg-transparent text-slate-100 placeholder-slate-400 text-[16px] sm:text-[15px] leading-6 resize-none focus:outline-none py-2 max-h-40 sm:max-h-44"
              />

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopStreaming}
                  className="p-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 transition shrink-0"
                  title="Stop generating"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim() && !attachment && researchFindings.length === 0}
                  className="p-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-600 text-slate-950 font-semibold transition shrink-0 shadow-sm"
                  title="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>

            <div
              className={`${
                isKeyboardOpen ? "hidden sm:flex" : "flex"
              } mt-2 pb-[env(safe-area-inset-bottom)] flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2">
                <span>Chetak AI • Ananta Labs India</span>
                <span className="hidden md:inline text-slate-600">•</span>
                <span className="hidden md:inline">
                  SymPy mathematical verification &amp; multi-format document export active
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href="https://overbid.in/product/anantalabsindia"
                  target="_blank"
                  rel="nofollow"
                  title="Find us on overbid.in"
                  className="inline-flex items-center shrink-0 opacity-90 hover:opacity-100 transition"
                >
                  <img
                    src="https://overbid.in/badge.svg"
                    alt="Find us on overbid.in"
                    width={168}
                    height={54}
                    className="h-7 sm:h-9 w-auto object-contain"
                  />
                </a>
                <a
                  href="https://launchbuff.com/products/chetak-ai-m2uhax"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Featured on LaunchBuff"
                  className="inline-flex items-center shrink-0 opacity-90 hover:opacity-100 transition"
                >
                  <img
                    src="https://launchbuff.com/badge-featured-light.svg"
                    alt="Featured on LaunchBuff"
                    width={256}
                    height={80}
                    className="h-7 sm:h-9 w-auto object-contain"
                  />
                </a>
              </div>
            </div>
          </div>
        </footer>
      </div>

      {/* Interactive Scientific Paper Manuscript Canvas */}
      <ChetakCanvasPanel
        open={canvasOpen}
        title={canvasTitle}
        content={canvasContent}
        isStreaming={isStreaming}
        isHumanizing={humanizingId === "canvas"}
        isRemovingPlagiarism={isRemovingPlagiarism}
        isCheckingAiPlagiarism={isCheckingAiPlagiarism}
        isUploadingToCanvas={uploadingCanvasFile}
        canUseChetak12={canUseChetak12}
        sourceDocMeta={
          canvasSourceFile
            ? {
                fileName: canvasSourceFile.name,
                kind: canvasSourceFile.kind,
                tableCount: canvasSourceFile.tableCount,
                imageCount: canvasSourceFile.imageCount,
                docxLosslessReady: Boolean(
                  canvasSourceFile.kind === "docx" &&
                    canvasSourceFile.docxProseParagraphs &&
                    canvasSourceFile.docxProseParagraphs.length > 0 &&
                    !canvasDocxManualEdited
                ),
              }
            : null
        }
        plagiarismReport={canvasPlagiarismReport}
        verificationReport={canvasVerificationReport}
        originalityReport={canvasOriginalityReport}
        onDismissOriginalityReport={() => setCanvasOriginalityReport(null)}
        plagiarismError={canvasPlagiarismError}
        onDismissPlagiarismError={() => setCanvasPlagiarismError(null)}
        onCheckAiAndPlagiarism={handleCheckAiAndPlagiarismOnCanvas}
        onDownloadVerificationReport={() => handleDownloadVerificationReport()}
        onDismissVerificationReport={() => setCanvasVerificationReport(null)}
        referenceSources={canvasReferenceSources}
        onChangeReferenceSources={setCanvasReferenceSources}
        canRestoreOriginal={Boolean(canvasPrePlagiarismSnapshot)}
        progressLabel={canvasProgressLabel}
        onStopProgress={handleStopStreaming}
        onUploadToCanvas={(file) => handleUploadToCanvas(file)}
        onUploadForPlagiarism={(file) =>
          handleUploadToCanvas(file, { autoRemovePlagiarism: true })
        }
        onRemovePlagiarism={() => handleRemovePlagiarismOnCanvas()}
        rewriteStrength={rewriteStrength}
        onChangeRewriteStrength={setRewriteStrength}
        onRestoreOriginal={() => {
          if (canvasPrePlagiarismSnapshot !== null) {
            setCanvasContent(canvasPrePlagiarismSnapshot);
            setCanvasPlagiarismReport(null);
            setCanvasVerificationReport(null);
            setCanvasPlagiarismError(null);
            setCanvasDocxRewrittenMap(null);
            setCanvasDocxManualEdited(false);
            setCanvasPrePlagiarismSnapshot(null);
          }
        }}
        onChangeContent={(next) => {
          setCanvasContent(next);
          if (canvasSourceFile?.kind === "docx") {
            setCanvasDocxManualEdited(true);
          }
          if (canvasMsgId && activeSession) {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === activeSession.id
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === canvasMsgId ? { ...m, content: next } : m
                      ),
                    }
                  : s
              )
            );
          }
        }}
        onClose={() => setCanvasOpen(false)}
        onExport={(t, c, fmt) => handleCanvasExport(t, c, fmt)}
        onHumanizeCanvas={() => handleHumanizeContent("canvas", canvasContent, true)}
      />

      {/* Smart Mode Redirect Toast */}
      {redirectToast && (
        <div className="fixed top-4 right-4 z-[60] flex items-center gap-2 rounded-xl bg-[#0D1528]/95 border border-sky-500/45 shadow-2xl shadow-sky-950/70 backdrop-blur-md px-3.5 py-2.5 text-xs font-medium text-sky-100">
          <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>{redirectToast}</span>
          <button
            type="button"
            onClick={() => setRedirectToast(null)}
            className="ml-1 text-slate-400 hover:text-white transition"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Research AI Subscription Required Modal (General GPT -> Research AI Canvas redirect gate) */}
      {researchSubModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setResearchSubModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0D1528] border border-sky-500/40 shadow-2xl shadow-sky-950/70 p-6 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center">
              <div className="relative">
                <div className="absolute -inset-3 rounded-full bg-violet-500/20 blur-xl pointer-events-none" />
                <img
                  src="/chetak-logo.png"
                  alt="Chetak AI"
                  className="relative h-9 w-auto object-contain"
                />
              </div>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-500/35 text-sky-300 text-xs font-mono font-semibold">
              <BookOpen className="w-3.5 h-3.5" />
              Research AI (Canvas) + Chetak 1.2
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {researchSubModal}
            </p>
            <div className="pt-1 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setResearchSubModal(null);
                  setPricingModalOpen(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-500 hover:bg-violet-400 text-white font-semibold text-sm transition shadow-sm"
              >
                <Crown className="w-4 h-4 text-amber-200" />
                Take Subscription (Pro ₹149 • Ultra ₹199)
              </button>
              <button
                type="button"
                onClick={() => setResearchSubModal(null)}
                className="w-full px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium text-xs sm:text-sm transition"
              >
                Not Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chetak 1.2 Diagrams & Graphs Upgrade / Model Selection Modal */}
      {diagramGateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setDiagramGateModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0D1528] border border-sky-500/40 shadow-2xl shadow-sky-950/70 p-6 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center">
              <div className="relative">
                <div className="absolute -inset-3 rounded-full bg-sky-500/20 blur-xl pointer-events-none" />
                <img
                  src="/chetak-logo.png"
                  alt="Chetak 1.2"
                  className="relative h-9 w-auto object-contain"
                />
              </div>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-500/35 text-sky-300 text-xs font-mono font-semibold">
              <Sparkles className="w-3.5 h-3.5" />
              Chetak 1.2 Visual Diagrams &amp; Graphs
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {diagramGateModal}
            </p>
            <div className="pt-1 flex flex-col gap-2.5">
              {(authUsage?.allowsChetak12 || authUser?.allowsChetak12 || authUsage?.unlimited || authUser?.unlimited) && (
                <button
                  type="button"
                  onClick={() => {
                    const pending = pendingDiagramRequestRef.current;
                    setDiagramGateModal(null);
                    setModelTier("chetak-1.2-medium");
                    if (pending) {
                      pendingDiagramRequestRef.current = null;
                      setTimeout(() => {
                        sendMessage(pending.prompt, pending.mode, {
                          modelTierOverride: "chetak-1.2-medium",
                          retryAttachmentText: pending.attachmentText,
                          retryAttachmentName: pending.attachmentName,
                          dropMsgIds: [pending.userMsgId, pending.assistantMsgId],
                        });
                      }, 50);
                    }
                  }}
                  className="w-full px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition shadow-sm"
                >
                  Switch to Chetak 1.2 &amp; Generate with Diagrams
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDiagramGateModal(null);
                  setPricingModalOpen(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/45 text-violet-100 font-semibold text-sm transition"
              >
                <Crown className="w-4 h-4 text-amber-300" />
                Get Chetak 1.2 Membership (Pro ₹149 • Ultra ₹199)
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingDiagramRequestRef.current;
                  setDiagramGateModal(null);
                  if (pending) {
                    pendingDiagramRequestRef.current = null;
                    setTimeout(() => {
                      sendMessage(pending.prompt, pending.mode, {
                        skipDiagrams: true,
                        retryAttachmentText: pending.attachmentText,
                        retryAttachmentName: pending.attachmentName,
                        dropMsgIds: [pending.userMsgId, pending.assistantMsgId],
                      });
                    }, 50);
                  }
                }}
                className="w-full px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium text-xs sm:text-sm transition"
              >
                Continue Without Diagrams (Chetak 1.1)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chetak Usage Limit Reached Popup Modal */}
      {usageLimitModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setUsageLimitModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0D1528] border border-sky-500/35 shadow-2xl shadow-sky-950/60 p-6 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center">
              <div className="relative">
                <div className="absolute -inset-3 rounded-full bg-amber-500/15 blur-xl pointer-events-none" />
                <img
                  src="/chetak-logo.png"
                  alt="Chetak AI"
                  className="relative h-9 w-auto object-contain"
                />
              </div>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-mono font-semibold">
              <AlertCircle className="w-3.5 h-3.5" />
              Chetak Usage Limit Reached
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {usageLimitModal}
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
              {!authUser && (
                <button
                  type="button"
                  onClick={() => {
                    setUsageLimitModal(null);
                    setAuthModalMode("login");
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 font-semibold text-xs sm:text-sm transition"
                >
                  Sign In / Google
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setUsageLimitModal(null);
                  setPricingModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 text-white font-semibold text-xs sm:text-sm transition shadow-sm"
              >
                Upgrade Plan
              </button>
              <button
                type="button"
                onClick={() => setUsageLimitModal(null)}
                className="px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs sm:text-sm transition shadow-sm"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Login / Google Auth / Account & Personal Key Modal */}
      <ChetakAuthModal
        open={authModalMode !== null}
        mode={authModalMode || "login"}
        user={authUser}
        usage={authUsage}
        googleEnabled={googleEnabled}
        onClose={() => setAuthModalMode(null)}
        onOpenPricing={() => setPricingModalOpen(true)}
        onAuthSuccess={(u, usg) => {
          setAuthUser(u);
          setAuthUsage(usg);
        }}
        onLogout={() => {
          setAuthUser(null);
          setAuthUsage(null);
          setModelTier("chetak-1.1");
        }}
      />

      {/* Chetak Pricing & Razorpay Checkout Modal */}
      <ChetakPricingModal
        open={pricingModalOpen}
        user={authUser}
        usage={authUsage}
        onClose={() => setPricingModalOpen(false)}
        onRequireLogin={() => setAuthModalMode("login")}
        onPlanActivated={(u, usg) => {
          if (u) setAuthUser(u);
          if (usg) setAuthUsage(usg);
          refreshAuthStatus();
          const pending = pendingResearchRedirectRef.current;
          const unlocked = Boolean(
            u?.allowsChetak12 || usg?.allowsChetak12 || u?.unlimited || usg?.unlimited
          );
          if (pending && unlocked) {
            pendingResearchRedirectRef.current = null;
            setPricingModalOpen(false);
            setMode("research");
            setModelTier("chetak-1.2-medium");
            showRedirectToast("Switched to Research AI (Canvas) • Chetak 1.2 Med selected");
            setTimeout(() => {
              sendMessage(pending.prompt, "research", {
                modelTierOverride: "chetak-1.2-medium",
                retryAttachmentText: pending.attachmentText,
                retryAttachmentName: pending.attachmentName,
              });
            }, 80);
          }
        }}
      />

      {/* Interactive Chetak AI Tutorial Video Modal */}
      <ChetakTutorialModal
        open={tutorialOpen}
        isWelcome={tutorialIsWelcome}
        userName={authUser?.name}
        onClose={() => setTutorialOpen(false)}
      />
    </div>
  );
}
