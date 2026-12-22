import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

async function checkGradioSpaceHealth(baseUrl: string, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const hfToken = (process.env.HF_TOKEN || "").trim();
  const postHeaders: Record<string, string> = { "Content-Type": "application/json" };
  const sseHeaders: Record<string, string> = { Accept: "text/event-stream" };
  if (hfToken) {
    postHeaders["Authorization"] = `Bearer ${hfToken}`;
    sseHeaders["Authorization"] = `Bearer ${hfToken}`;
  }

  try {
    const startRes = await fetch(`${baseUrl}/gradio_api/call/health`, {
      method: "POST",
      headers: postHeaders,
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify({ data: [] }),
    });
    if (!startRes.ok) {
      clearTimeout(timer);
      return null;
    }
    const startJson = (await startRes.json()) as { event_id?: string };
    if (!startJson?.event_id) {
      clearTimeout(timer);
      return null;
    }

    const sseRes = await fetch(
      `${baseUrl}/gradio_api/call/health/${encodeURIComponent(startJson.event_id)}`,
      {
        method: "GET",
        headers: sseHeaders,
        signal: controller.signal,
        cache: "no-store",
      }
    );
    if (!sseRes.ok || !sseRes.body) {
      clearTimeout(timer);
      return null;
    }

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let currentEvent = "";
    let completedRaw = "";

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) {
        currentEvent = "";
        return;
      }
      if (trimmed.startsWith("event:")) {
        currentEvent = trimmed.slice(6).trim();
        return;
      }
      if (trimmed.startsWith("data:") && currentEvent === "complete") {
        completedRaw = trimmed.slice(5).trim();
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) handleLine(line);
      if (completedRaw) break;
    }
    if (!completedRaw && buf.trim()) handleLine(buf);
    clearTimeout(timer);

    if (!completedRaw || completedRaw === "null") return null;
    const arr = JSON.parse(completedRaw);
    const jsonStr = Array.isArray(arr) && typeof arr[0] === "string" ? arr[0] : "";
    if (!jsonStr) return null;
    return JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function GET() {
  const CHETAK_API_URL = (
    process.env.CHETAK_7B_CORE_URL ||
    process.env.CHETAK_GO_SOVEREIGN_URL ||
    process.env.CHETAK_API_URL ||
    "http://127.0.0.1:8000"
  ).replace(/\/$/, "");
  const nvidiaConfigured = Boolean((process.env.NVIDIA_API_KEY || "").trim());

  if (CHETAK_API_URL.includes(".hf.space")) {
    const data = await checkGradioSpaceHealth(CHETAK_API_URL, 5500);
    if (!data) {
      return NextResponse.json(
        {
          online: false,
          status: "offline",
          model: "CHETAK v1.3 (7B)",
          source: "huggingface-space",
          nvidia_configured: nvidiaConfigured,
          hybrid_active: false,
          detail: "Hugging Face ZeroGPU Space is starting or unreachable.",
        },
        { status: 200 }
      );
    }
    const isOnline = Boolean(data.ready ?? data.is_loaded);
    return NextResponse.json(
      {
        online: isOnline,
        source: "huggingface-space",
        nvidia_configured: nvidiaConfigured,
        hybrid_active: isOnline && nvidiaConfigured,
        ...data,
      },
      { status: 200 }
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(`${CHETAK_API_URL}/health`, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return NextResponse.json(
        {
          online: false,
          status: "error",
          model: "CHETAK v1.3 (7B)",
          nvidia_configured: nvidiaConfigured,
          hybrid_active: false,
          detail: `Chetak inference server returned HTTP ${res.status}`,
        },
        { status: 200 }
      );
    }

    const data = await res.json();
    const isOnline = Boolean(data.is_loaded);
    return NextResponse.json(
      {
        online: isOnline,
        nvidia_configured: nvidiaConfigured,
        hybrid_active: isOnline && nvidiaConfigured,
        ...data,
      },
      { status: 200 }
    );
  } catch {
    clearTimeout(timeout);
    return NextResponse.json(
      {
        online: false,
        status: "offline",
        model: "CHETAK v1.3 (7B)",
        nvidia_configured: nvidiaConfigured,
        hybrid_active: false,
        detail: "CHETAK 7B inference service is not running.",
      },
      { status: 200 }
    );
  }
}
