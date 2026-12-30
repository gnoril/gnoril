import { useEffect, useState } from 'react'

// Exact 20x10 pixel silhouette sampled from Gnoril's logo
const GNORIL_BODY_PATH =
  'M2 0h9v1h-9zM14 0h3v1h-3zM1 1h10v1h-10zM13 1h5v1h-5zM0 2h19v2h-19zM0 4h20v2h-20zM1 6h19v1h-19zM2 7h18v1h-18zM2 8h5v1h-5zM8 8h11v1h-11zM3 9h3v1h-3zM8 9h6v1h-6zM15 9h3v1h-3z'

interface PixelGnorilProps {
  size?: number
  className?: string
  onClick?: () => void
  title?: string
}

export function PixelGnoril({ size = 28, className = '', onClick, title }: PixelGnorilProps) {
  const [blink, setBlink] = useState(false)
  const [hopping, setHopping] = useState(false)

  useEffect(() => {
    let timeoutId: number
    const scheduleBlink = () => {
      timeoutId = window.setTimeout(() => {
        setBlink(true)
        timeoutId = window.setTimeout(() => {
          setBlink(false)
          scheduleBlink()
        }, 130)
      }, 3200 + Math.random() * 3800)
    }
    scheduleBlink()
    return () => window.clearTimeout(timeoutId)
  }, [])

  const handleClick = () => {
    setHopping(true)
    window.setTimeout(() => setHopping(false), 320)
    onClick?.()
  }

  return (
    <svg
      viewBox="-1 -2 22 13"
      width={size}
      height={Math.round(size * 0.6)}
      shapeRendering="crispEdges"
      onClick={onClick ? handleClick : undefined}
      role="img"
      aria-label={title || 'Gnoril'}
      className={`select-none shrink-0 text-foreground transition-transform duration-200 ${
        hopping ? '-translate-y-1 scale-y-95' : ''
      } ${onClick ? 'cursor-pointer' : ''} ${className}`}
    >
      <path d={GNORIL_BODY_PATH} fill="currentColor" />
      {blink ? (
        <path d="M7 5h2v1h-2zM12 5h2v1h-2z" className="fill-background" />
      ) : (
        <path d="M7 4h1v2h-1zM12 4h1v2h-1z" className="fill-background" />
      )}
    </svg>
  )
}
