"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export default function NavLink({ href, label, hotkey }: { href: string; label: string; hotkey?: string }) {
  const path = usePathname();
  const active = path === href || path.startsWith(href + "/");
  return (
    <Link
      href={href}
      className={`flex items-center justify-between rounded px-3 py-1.5 text-sm ${active ? "bg-brand-700 text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white"}`}
    >
      <span>{label}</span>
      {hotkey && <span className="text-[10px] text-slate-400">{hotkey}</span>}
    </Link>
  );
}
