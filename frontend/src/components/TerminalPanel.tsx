"use client";

import { useEffect, useRef, useState } from "react";
import { TerminalSquare, X, Trash2 } from "lucide-react";

type Props = {
  open: boolean;
  onClose: () => void;
};

export default function TerminalPanel({ open, onClose }: Props) {
  const [status, setStatus] = useState<"connecting" | "connected" | "closed" | "error">("connecting");
  const [loadError, setLoadError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<any>(null);
  const fitRef = useRef<any>(null);

  useEffect(() => {
    if (!open) return;

    let disposed = false;
    let ws: WebSocket | null = null;
    let term: any = null;
    let fitAddon: any = null;
    let resizeObserver: ResizeObserver | null = null;

    const setup = async () => {
      setStatus("connecting");
      setLoadError(null);

      let XTermMod: any;
      let FitMod: any;
      try {
        XTermMod = await import("@xterm/xterm");
        FitMod = await import("@xterm/addon-fit");
        // @ts-ignore - css module side effect
        await import("@xterm/xterm/css/xterm.css");
      } catch (e: any) {
        setStatus("error");
        setLoadError("Terminal UI dependency missing. Run: cd frontend && npm install");
        return;
      }

      if (disposed || !containerRef.current) return;

      term = new XTermMod.Terminal({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        theme: {
          background: "#0b0f14",
          foreground: "#d1d5db",
          cursor: "#a3e635",
          selectionBackground: "#334155",
        },
        convertEol: false,
        scrollback: 5000,
      });
      fitAddon = new FitMod.FitAddon();
      term.loadAddon(fitAddon);
      term.open(containerRef.current);
      fitAddon.fit();
      term.focus();
      termRef.current = term;
      fitRef.current = fitAddon;

      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const backendHost = process.env.NEXT_PUBLIC_API_URL
        ? process.env.NEXT_PUBLIC_API_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")
        : `${window.location.hostname}:8000`;
      const wsUrl = `${proto}://${backendHost}/api/terminal/ws`;

      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      const sendResize = () => {
        if (!ws || ws.readyState !== WebSocket.OPEN || !term) return;
        ws.send(JSON.stringify({ type: "resize", rows: term.rows, cols: term.cols }));
      };

      ws.onopen = () => {
        if (disposed) return;
        setStatus("connected");
        fitAddon.fit();
        sendResize();
        term.focus();
      };

      ws.onmessage = (ev) => {
        if (disposed) return;
        const text = typeof ev.data === "string" ? ev.data : "";
        term.write(text);
      };

      ws.onerror = () => { if (!disposed) setStatus("error"); };
      ws.onclose = () => {
        if (disposed) return;
        setStatus((s) => (s === "error" ? s : "closed"));
        wsRef.current = null;
      };

      term.onData((data: string) => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(data);
      });

      // Handle Ctrl+C copy when there is selection, else send interrupt.
      term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
        if (ev.type !== "keydown") return true;
        if (ev.ctrlKey && ev.key.toLowerCase() === "c") {
          const sel = term.getSelection();
          if (sel) {
            navigator.clipboard?.writeText(sel).catch(() => {});
            return false;
          }
          return true; // let xterm send ^C
        }
        if (ev.ctrlKey && ev.key.toLowerCase() === "v") {
          // allow paste; browser paste event will handle
          return true;
        }
        if (ev.key === "Escape") {
          // let global handler close
          return true;
        }
        return true;
      });

      const onPaste = (e: ClipboardEvent) => {
        const text = e.clipboardData?.getData("text");
        if (text && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(text);
          e.preventDefault();
        }
      };
      containerRef.current?.addEventListener("paste", onPaste);

      resizeObserver = new ResizeObserver(() => {
        try {
          fitAddon.fit();
          sendResize();
        } catch {}
      });
      resizeObserver.observe(containerRef.current);

      // store cleanup extras on term for outer cleanup
      (term as any).__onPaste = onPaste;
    };

    setup();

    return () => {
      disposed = true;
      try { resizeObserver?.disconnect(); } catch {}
      try {
        const t = termRef.current;
        const el = containerRef.current;
        if (t && el && (t as any).__onPaste) el.removeEventListener("paste", (t as any).__onPaste);
      } catch {}
      try { ws?.close(); } catch {}
      try { term?.dispose(); } catch {}
      wsRef.current = null;
      termRef.current = null;
      fitRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const statusColor = status === "connected" ? "#22c55e" : status === "connecting" ? "#f59e0b" : "#ef4444";
  const statusLabel = status === "connected" ? "Connected to backend container" : status === "connecting" ? "Connecting..." : status === "error" ? "Connection error" : "Disconnected";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Backend container terminal"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
        zIndex: 1200,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(1100px, 100%)",
          height: "min(78vh, 760px)",
          background: "#0b0f14",
          border: "1px solid #2a2f3a",
          borderRadius: "12px",
          boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", padding: "0.75rem 1rem", borderBottom: "1px solid #2a2f3a", background: "#11161d" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", minWidth: 0 }}>
            <TerminalSquare size={16} color="#a3e635" />
            <span style={{ color: "#e5e7eb", fontSize: "0.9rem", fontWeight: 600 }}>Backend Terminal</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", color: "#9ca3af", fontSize: "0.75rem" }}>
              <span style={{ width: 7, height: 7, borderRadius: 999, background: statusColor, display: "inline-block" }} />
              {statusLabel}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
            <button type="button" className="btn-ghost btn-sm" onClick={() => termRef.current?.clear()} title="Clear terminal" aria-label="Clear terminal">
              <Trash2 size={14} />
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={onClose} aria-label="Close terminal">
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, padding: "0.5rem", background: "#0b0f14" }}>
          {loadError ? (
            <div style={{ color: "#fca5a5", padding: "1rem", fontFamily: "monospace", fontSize: 13 }}>
              {loadError}
            </div>
          ) : (
            <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
          )}
        </div>

        <div style={{ padding: "0.5rem 1rem", borderTop: "1px solid #1f2937", background: "#0b0f14", color: "#6b7280", fontSize: "0.72rem" }}>
          Shell inside the backend container (not your host). Esc closes.
        </div>
      </div>
    </div>
  );
}
