interface BrandLogoProps {
  showWordmark?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function BrandLogo({ showWordmark = true, size = 'md' }: BrandLogoProps) {
  const iconDims = size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-11 w-11' : 'h-8 w-8';
  const textSize = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconDims} shrink-0`}
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="14" fill="#070D19" />
        <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="13.25" stroke="#1E3A5F" strokeWidth="1.5" />
        {/* Brazo vertical e impulso direccional azul oscuro/eléctrico */}
        <path
          d="M15 15H30.5C41.8 15 49 21.8 49 32C49 42.2 41.8 49 30.5 49H15V39.5H29.5C35.8 39.5 39.4 36.6 39.4 32C39.4 27.4 35.8 24.5 29.5 24.5H15V15Z"
          fill="#F8FAFC"
        />
        {/* Flecha / cuña direccional frontal característica del isotipo Delivery Plus */}
        <path
          d="M15 26.2H29.2L35.4 32L29.2 37.8H15V26.2Z"
          fill="#0EA5E9"
        />
        <path
          d="M27.2 26.2L35.4 32L27.2 37.8V34.2H15V29.8H27.2V26.2Z"
          fill="#38BDF8"
        />
      </svg>
      {showWordmark && (
        <span className={`${textSize} font-display font-bold tracking-tight whitespace-nowrap`}>
          <span className="text-white">DELIVERY</span>{' '}
          <span className="text-[#38BDF8]">PLUS</span>
        </span>
      )}
    </span>
  );
}
