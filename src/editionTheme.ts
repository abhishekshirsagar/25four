type Rgb = [number, number, number]
type EditionTheme = Readonly<{ accent: string; ink: string; inset: string; shadow: string }>
const themes = new Map<string, EditionTheme>()

function contrastOnWhite(channels: Rgb) {
  const linear = channels.map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 1.05 / (linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722 + 0.05)
}

function hex(channels: Rgb) {
  return `#${channels.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
}

export function createEditionTheme(accent: string) {
  const cached = themes.get(accent)
  if (cached) return cached
  const packed = Number.parseInt(accent.slice(1), 16)
  let channels: Rgb = [packed >> 16, (packed >> 8) & 255, packed & 255]
  while (contrastOnWhite(channels) < 7) {
    channels = channels.map((channel) => Math.floor(channel * 0.96)) as Rgb
  }
  const ink = hex(channels)
  const theme = Object.freeze({
    accent,
    ink,
    inset: ink === '#02144c' ? '#061b56' : hex(channels.map((channel) => channel * 0.975 + 255 * 0.025) as Rgb),
    shadow: ink === '#02144c' ? '#010b30' : hex(channels.map((channel) => channel * 0.65) as Rgb),
  })
  themes.set(accent, theme)
  return theme
}