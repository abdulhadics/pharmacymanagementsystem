import Link from "next/link";

const LINKS = [
  { href: "/settings", label: "Pharmacy" },
  { href: "/settings/users", label: "Users" },
  { href: "/settings/counters", label: "Counters & printers" },
  { href: "/settings/backup", label: "Backup & restore" },
  { href: "/settings/import", label: "Import" },
  { href: "/settings/audit", label: "Audit log" },
];

export default function SettingsNav({ active }: { active: string }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${active === l.href ? "border-brand-700 font-semibold text-brand-800" : "border-transparent text-slate-600"}`}>
          {l.label}
        </Link>
      ))}
    </div>
  );
}
