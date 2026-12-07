/** Decorative loading placeholders; the containing status retains the real message. */
export function Skeleton() {
  return <div aria-hidden="true" className="mt-4 grid gap-2.5">
    <div className="motion-skeleton w-full" />
    <div className="motion-skeleton w-4/5" />
    <div className="motion-skeleton w-1/2" />
  </div>;
}
