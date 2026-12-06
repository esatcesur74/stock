/** Shown instantly while a page loads its data. */
export default function Loading() {
  return (
    <div className="animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-48 rounded-xl bg-neutral-200" />
      <div className="grid gap-4 md:grid-cols-3">
        <div className="h-28 rounded-2xl bg-neutral-200" />
        <div className="h-28 rounded-2xl bg-neutral-200" />
        <div className="h-28 rounded-2xl bg-neutral-200" />
      </div>
      <div className="h-64 rounded-2xl bg-neutral-200" />
    </div>
  );
}
