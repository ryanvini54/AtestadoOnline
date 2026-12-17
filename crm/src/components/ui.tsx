import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X } from "lucide-react";

export function CrmCard({
  children,
  className = "",
  interactive = false,
}: {
  children: ReactNode;
  className?: string;
  interactive?: boolean;
}) {
  return (
    <div className={`nx-card ${interactive ? "nx-card-interactive" : ""} ${className}`}>
      {children}
    </div>
  );
}

export function CrmButton({
  children,
  variant = "default",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "blue" | "danger";
}) {
  const variantClass =
    variant === "primary"
      ? "nx-btn-primary"
      : variant === "blue"
        ? "nx-btn-blue"
        : variant === "danger"
          ? "nx-btn-danger"
          : "";
  return (
    <button {...rest} className={`nx-btn ${variantClass} ${className}`}>
      {children}
    </button>
  );
}

export function CrmBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "mint" | "blue" | "amber" | "red";
}) {
  const cls =
    tone === "mint"
      ? "nx-badge-mint"
      : tone === "blue"
        ? "nx-badge-blue"
        : tone === "amber"
          ? "nx-badge-amber"
          : tone === "red"
            ? "nx-badge-red"
            : "";
  return <span className={`nx-badge ${cls}`}>{children}</span>;
}

export function StatusPulse({ status }: { status: "online" | "warn" | "offline" }) {
  return <span className={`nx-dot ${status}`} aria-hidden="true" />;
}

export function AnimatedCounter({
  value,
  suffix = "",
  decimals = 0,
}: {
  value: number;
  suffix?: string;
  decimals?: number;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setDisplay(value);
      return;
    }
    const startVal = display;
    const diff = value - startVal;
    if (Math.abs(diff) < 0.001) {
      setDisplay(value);
      return;
    }
    const duration = 380;
    const startTs = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTs) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(startVal + diff * eased);
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const formatted =
    decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString("pt-BR");
  return (
    <span className="nx-tabular">
      {formatted}
      {suffix}
    </span>
  );
}

export function CrmEmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="nx-empty">
      {icon ? (
        <div style={{ display: "inline-flex", marginBottom: 10, color: "var(--nx-mint)" }}>
          {icon}
        </div>
      ) : null}
      <div style={{ fontWeight: 600, fontSize: 14, color: "var(--nx-text)" }}>{title}</div>
      <p style={{ fontSize: 12.5, color: "var(--nx-text-muted)", margin: "6px auto 0", maxWidth: 420 }}>
        {description}
      </p>
      {action ? <div style={{ marginTop: 14 }}>{action}</div> : null}
    </div>
  );
}

export function CrmSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="nx-skeleton"
          style={{ width: i === rows - 1 ? "65%" : "100%", height: 18 }}
        />
      ))}
    </div>
  );
}

export function CrmModal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="nx-overlay" role="dialog" aria-modal="true" aria-label={title}>
      <div className="nx-modal">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="nx-btn"
            style={{ padding: "5px 8px" }}
            aria-label="Fechar"
          >
            <X size={15} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CrmDrawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="nx-drawer-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="nx-drawer">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingBottom: 14,
            marginBottom: 16,
            borderBottom: "1px solid var(--nx-border)",
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="nx-btn"
            style={{ padding: "5px 8px" }}
            aria-label="Fechar"
          >
            <X size={15} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
