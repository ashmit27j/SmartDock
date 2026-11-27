import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <p className="font-mono text-sm text-muted">#REF!</p>
      <h1 className="mt-2 text-2xl font-semibold text-fg">That page doesn't exist.</h1>
      <p className="mt-2 text-sm text-muted">The link may be old, or the page has moved.</p>
      <Link href="/" className="mt-6 inline-block text-fg underline underline-offset-2">
        Back to the home page
      </Link>
    </div>
  );
}
