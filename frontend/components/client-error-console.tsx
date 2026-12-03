"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { getDesktopBridge } from "@/lib/desktop";

type Report = {
  message: string;
  stack: string;
  page: string;
  at: string;
};

type State = {
  report: Report | null;
  copied: boolean;
  /** A render crash. Hide the broken tree so React does not throw again on the same paint. */
  fatal: boolean;
};

function clip(value: string, max: number): string {
  const text = value.replace(/\s+$/g, "");
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…`;
}

function describe(error: unknown): { message: string; stack: string } {
  if (error instanceof Error) {
    return {
      message: error.message || error.name || "Unknown error",
      stack: error.stack || "",
    };
  }
  return { message: typeof error === "string" ? error : "Unknown error", stack: "" };
}

function buildReport(error: unknown): Report {
  const detail = describe(error);
  return {
    message: clip(detail.message, 2000),
    stack: clip(detail.stack, 6000),
    page: typeof window === "undefined" ? "" : window.location.href,
    at: new Date().toISOString(),
  };
}

function reportText(report: Report): string {
  return [
    "Flow client error",
    `When: ${report.at}`,
    `Page: ${report.page}`,
    `Message: ${report.message}`,
    report.stack ? `Stack:\n${report.stack}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function sendReport(report: Report) {
  try {
    void getDesktopBridge()?.reportClientError?.({
      message: report.message,
      stack: report.stack,
      page: report.page,
      at: report.at,
    });
  } catch {
    /* the on-screen report still stands */
  }
}

function ErrorCard({
  report,
  copied,
  onCopy,
  onDismiss,
}: {
  report: Report;
  copied: boolean;
  onCopy: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="desktop-no-drag fixed inset-x-3 bottom-3 z-[200] mx-auto max-w-3xl rounded-xl border-2 border-destructive bg-card p-4 text-card-foreground shadow-2xl">
      <p className="text-sm font-semibold">This screen crashed</p>
      <p className="mt-1 text-sm text-destructive">{report.message}</p>
      <p className="mt-2 text-xs text-muted-foreground">
        Press F12 to open the desktop console. Copy sends this report, and Flow also writes it to
        Documents\LedgerFlow\logs\renderer.log.
      </p>
      {report.stack ? (
        <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2 text-[11px] leading-relaxed text-muted-foreground">
          {report.stack}
        </pre>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
          onClick={onCopy}
        >
          {copied ? "Copied" : "Copy report"}
        </button>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium"
          onClick={onDismiss}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

export class ClientErrorConsole extends Component<{ children: ReactNode }, State> {
  state: State = { report: null, copied: false, fatal: false };
  lastSent = "";

  remember(report: Report) {
    const key = `${report.message}\n${report.stack.slice(0, 120)}`;
    if (this.lastSent === key) return;
    this.lastSent = key;
    sendReport(report);
  }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { report: buildReport(error), copied: false, fatal: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    const report = buildReport(error);
    if (info.componentStack) {
      report.stack = clip(`${report.stack}\n${info.componentStack}`, 6000);
    }
    this.remember(report);
    this.setState({ report, copied: false, fatal: true });
  }

  componentDidMount() {
    window.addEventListener("error", this.onWindowError);
    window.addEventListener("unhandledrejection", this.onRejection);
  }

  componentWillUnmount() {
    window.removeEventListener("error", this.onWindowError);
    window.removeEventListener("unhandledrejection", this.onRejection);
  }

  onWindowError = (event: ErrorEvent) => {
    const error = event.error ?? event.message;
    if (!error) return;
    const report = buildReport(error);
    if (report.message === "Script error." || /ResizeObserver loop/i.test(report.message)) return;
    this.remember(report);
    this.setState((current) => ({ report, copied: false, fatal: current.fatal }));
  };

  onRejection = (event: PromiseRejectionEvent) => {
    const report = buildReport(event.reason);
    if (!report.message || /ResizeObserver loop/i.test(report.message)) return;
    this.remember(report);
    this.setState((current) => ({ report, copied: false, fatal: current.fatal }));
  };

  copy = async () => {
    const report = this.state.report;
    if (!report) return;
    const text = reportText(report);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    this.setState({ copied: true });
  };

  render() {
    const { report, copied, fatal } = this.state;
    const card = report ? (
      <ErrorCard
        report={report}
        copied={copied}
        onCopy={() => void this.copy()}
        onDismiss={() => this.setState({ report: null, copied: false, fatal: false })}
      />
    ) : null;
    if (fatal) return card;
    return (
      <>
        {this.props.children}
        {card}
      </>
    );
  }
}
