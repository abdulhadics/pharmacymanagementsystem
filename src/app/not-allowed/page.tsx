import Link from "next/link";

export default function NotAllowed() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <div className="card max-w-md text-center">
        <h1 className="page-title mb-2">Not allowed</h1>
        <p className="mb-4 text-sm text-slate-600">Your role cannot open this page. Ask Admin if you need access.</p>
        <Link href="/dashboard" className="btn btn-primary">Back to dashboard</Link>
      </div>
    </main>
  );
}
