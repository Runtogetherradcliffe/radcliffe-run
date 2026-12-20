interface Props {
  slug: string
  alt?: string
  style?: React.CSSProperties
  className?: string
}

/**
 * Renders a route map image. Always the light map, in both site themes: the dark
 * set is hard to read (Paul, 20 Dec 2026). The native app does the same.
 */
export default function ThemeMapImage({ slug, alt = '', style, className }: Props) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/route-maps/light/${slug}.webp`} alt={alt} style={style} className={className} />
  )
}
