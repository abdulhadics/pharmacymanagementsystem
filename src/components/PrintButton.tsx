"use client";
import { useEffect } from "react";

export default function PrintButton({ label = "Print", auto = false }: { label?: string; auto?: boolean }) {
  useEffect(() => {
    if (auto) {
      const t = setTimeout(() => window.print(), 250);
      return () => clearTimeout(t);
    }
  }, [auto]);
  return (
    <button className="btn btn-primary no-print" onClick={() => window.print()}>
      {label}
    </button>
  );
}
