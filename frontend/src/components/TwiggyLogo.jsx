export default function TwiggyLogo({ className = 'w-10 h-10', alt = 'Twiggy Genie logo' }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-xl overflow-hidden shadow-sm shrink-0 bg-[#FC8019] ${className}`}
    >
      <img
        src="/twiggy-logo.jpg"
        alt={alt}
        className="w-full h-full object-cover scale-[1.3]"
        draggable="false"
      />
    </span>
  )
}
