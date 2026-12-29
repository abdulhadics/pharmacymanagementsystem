"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Two jobs on every screen:
 * 1. Idle lock (FR-AUTH-05): no keyboard/mouse activity for the configured minutes -> sign out.
 * 2. Network check (FR-CTR-06): pings the main computer every 5 seconds and shows a red banner
 *    when it cannot be reached, so the cashier knows a bill cannot be saved right now.
 */
export default function SessionWatcher({ idleMinutes }: { idleMinutes: number }) {
  const router = useRouter();
  const lastActivity = useRef(Date.now());
  const lastReported = useRef(Date.now());
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const mark = () => (lastActivity.current = Date.now());
    const events = ["keydown", "mousedown", "mousemove", "touchstart", "wheel"];
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));

    const F2 = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        router.push("/pos");
      }
    };
    window.addEventListener("keydown", F2);

    const tick = async () => {
      const idleFor = Date.now() - lastActivity.current;
      if (idleFor > idleMinutes * 60_000) {
        window.location.href = "/lock";
        return;
      }
      const active = lastActivity.current > lastReported.current;
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 4000);
        const res = await fetch(`/api/health${active ? "?active=1" : ""}`, { cache: "no-store", signal: ctl.signal });
        clearTimeout(t);
        const body = await res.json().catch(() => ({}));
        setOnline(res.ok && body.ok);
        if (active) lastReported.current = Date.now();
        if (body.session === "expired") window.location.href = "/login?reason=idle";
      } catch {
        setOnline(false);
      }
      window.dispatchEvent(new CustomEvent("pms:network", { detail: { online: navigator.onLine } }));
    };
    const id = setInterval(tick, 5000);
    const offline = () => setOnline(false);
    window.addEventListener("offline", offline);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(id);
      events.forEach((e) => window.removeEventListener(e, mark));
      window.removeEventListener("keydown", F2);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", tick);
    };
  }, [idleMinutes, router]);

  useEffect(() => {
    (window as unknown as { __pmsOnline?: boolean }).__pmsOnline = online;
    window.dispatchEvent(new CustomEvent("pms:online", { detail: online }));
  }, [online]);

  if (online) return null;
  return (
    <div className="no-print sticky top-0 z-50 bg-red-700 px-4 py-2 text-center text-sm font-semibold text-white">
      Connection to the main computer is lost. Bills cannot be saved until it is back. Check the network cable or Wi-Fi.
    </div>
  );
}
