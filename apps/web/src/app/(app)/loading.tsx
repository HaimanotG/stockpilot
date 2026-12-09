export default function Loading() {
  return (
    <div className="space-y-4">
      <div className="skeleton-line h-5 w-48" />
      <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
        <div className="card h-64 p-6">
          <div className="skeleton-line h-3 w-32" />
          <div className="skeleton-line mt-6 h-8 w-3/4" />
          <div className="skeleton-line mt-3 h-3 w-2/3" />
          <div className="skeleton-line mt-8 h-2 w-full" />
        </div>
        <div className="card h-64 p-5">
          <div className="skeleton-line h-3 w-24" />
          <div className="skeleton-line mt-6 h-3 w-full" />
          <div className="skeleton-line mt-3 h-3 w-5/6" />
          <div className="skeleton-line mt-3 h-3 w-4/6" />
          <div className="skeleton-line mt-6 h-9 w-full" />
        </div>
      </div>
      <div className="card grid grid-cols-2 gap-px overflow-hidden bg-line-soft sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="bg-panel p-5">
            <div className="skeleton-line h-2.5 w-20" />
            <div className="skeleton-line mt-4 h-6 w-24" />
          </div>
        ))}
      </div>
      <div className="card h-72 p-5">
        <div className="skeleton-line h-3 w-28" />
        <div className="skeleton-line mt-6 h-44 w-full" />
      </div>
    </div>
  );
}
