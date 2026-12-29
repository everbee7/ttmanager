/** The two T of the logo without their tile. `moving`: they are drawn again and again, as long as something is going on. */
export function BrandMark({ size = 24, moving = false, className = "" }: { size?: number; moving?: boolean; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="12 14 72 68" className={`shrink-0 ${moving ? "brand-moving" : ""} ${className}`} aria-hidden="true">
      <g fill="#ffc414">
        <rect className="brand-part brand-bar brand-back" x="46" y="40" width="34" height="11" />
        <rect className="brand-part brand-stem brand-back" x="57.5" y="51" width="11" height="23" />
      </g>
      <g fill="#ff981a">
        <rect className="brand-part brand-bar" x="16" y="22" width="40" height="12" />
        <rect className="brand-part brand-stem" x="30" y="34" width="12" height="40" />
      </g>
    </svg>
  );
}

/** The app is busy: the moving logo in a soft light, with a word on what it does. */
export function BrandLoader({ label, size = 56 }: { label?: string; size?: number }) {
  return (
    <div className="anim-fade flex flex-col items-center gap-4" role="status" aria-label={label ?? "Loading"}>
      <div className="relative grid place-items-center" style={{ width: size * 1.9, height: size * 1.9 }}>
        <span className="brand-glow absolute inset-0 rounded-full" />
        <BrandMark size={size} moving className="relative" />
      </div>
      {label && <span className="shimmer-text text-[13px] font-medium">{label}</span>}
    </div>
  );
}
