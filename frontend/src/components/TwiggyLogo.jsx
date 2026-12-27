export default function TwiggyLogo({
  className = 'w-10 h-10',
  variant = 'default', // 'default' | 'inverted'
  alt = 'Twiggy Genie logo',
}) {
  const isInverted = variant === 'inverted'
  const idSuffix = isInverted ? 'inv' : 'def'

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={alt}
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient
          id={`twiggy-bg-${idSuffix}`}
          x1="0"
          y1="0"
          x2="64"
          y2="64"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={isInverted ? '#FFFFFF' : '#FC8019'} />
          <stop offset="100%" stopColor={isInverted ? '#FFF3E8' : '#FF9A3C'} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#twiggy-bg-${idSuffix})`} />
      <path
        d="M32 10C29.8 16.4 17 21.8 17 34.2C17 44.6 26.2 50.6 32 54.4C37.8 50.6 47 44.6 47 34.2C47 21.8 34.2 16.4 32 10Z"
        fill={isInverted ? '#FC8019' : '#FFFFFF'}
      />
      <path
        d="M32 24.5C32.7 29.1 34.9 31.3 39.5 32C34.9 32.7 32.7 34.9 32 39.5C31.3 34.9 29.1 32.7 24.5 32C29.1 31.3 31.3 29.1 32 24.5Z"
        fill={isInverted ? '#FFFFFF' : '#FC8019'}
      />
    </svg>
  )
}
