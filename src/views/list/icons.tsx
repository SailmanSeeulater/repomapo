const Svg = ({ d, size = 16, fill = false }: { d: string; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
)
export const PlayIcon = ({ size = 14 }: { size?: number }) => <Svg size={size} fill d="M4.5 2.9v10.2c0 .6.65.95 1.15.62l7.7-5.1a.74.74 0 0 0 0-1.24l-7.7-5.1a.74.74 0 0 0-1.15.62Z" />
export const PauseIcon = () => <Svg size={14} fill d="M4 3h3v10H4zM9 3h3v10H9z" />
export const LeftIcon = () => <Svg d="M10 3.5 5.5 8l4.5 4.5" />
export const RightIcon = () => <Svg d="M6 3.5 10.5 8 6 12.5" />
export const DownIcon = () => <Svg size={14} d="M3.5 6 8 10.5 12.5 6" />
export const SearchIcon = () => <Svg d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10Zm3.6-1.4L14 14" />
