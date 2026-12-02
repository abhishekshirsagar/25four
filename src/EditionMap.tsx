import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import rajasthanOutlineUrl from './assets/rajasthan-outline.svg?url'

export type KamanEdition = {
  id: string
  name: string
  coordinates: [number, number]
  color: string
  markerOffset?: [number, number]
  labelPosition?: 'above' | 'below'
  body: string
}

type EditionMapProps = {
  editions: KamanEdition[]
  visible: boolean
  selected: KamanEdition
  onSelect: (edition: KamanEdition) => void
  artworkLayer: HTMLDivElement | null
}

function mapPoint([latitude, longitude]: KamanEdition['coordinates']) {
  return { x: 55 + (longitude - 69.4) * 35, y: 22 + (30.3 - latitude) * 39 }
}

const outlineBounds = { left: 57.28, top: 25.74, right: 364.64, bottom: 305.3 }
const markerOffsets: Record<string, number> = { bagru: -12, sanganer: 12 }
const referenceLamp = { centerX: 720, top: 208, height: 285 }
const referenceLayouts: Record<string, { x: number; y: number; width: number; headerGap?: number; aboveTitle?: boolean }> = {
  bagru: { x: 524, y: 88, width: 691.188 },
  pipar: { x: 188, y: 102, width: 689.094 },
  kota: { x: 524, y: 78, width: 691.188 },
  sikar: { x: 522, y: 88, width: 691.188 },
  sanganer: { x: 541, y: 108, width: 691.188 },
}

export default function EditionMap({ editions, visible, selected, onSelect, artworkLayer }: EditionMapProps) {
  const mapFocus = useRef<HTMLDivElement>(null)
  const previousEdition = useRef<string | null>(null)
  const layoutId = selected.id === 'barmer' ? 'pipar' : selected.id
  const layoutEdition = editions.find((edition) => edition.id === layoutId) ?? selected
  const point = mapPoint(layoutEdition.coordinates)
  const reference = referenceLayouts[layoutId] ?? referenceLayouts.bagru
  const mapStyle = { '--edition-color': selected.color } as CSSProperties

  useLayoutEffect(() => {
    const focus = mapFocus.current
    const viewport = artworkLayer?.closest<HTMLElement>('.experience-sticky')
    const header = viewport?.querySelector<HTMLElement>('.site-header')
    const identity = viewport?.querySelector<HTMLElement>('.edition-identity')
    const narrative = viewport?.querySelector<HTMLElement>('.narrative')
    const artwork = focus?.querySelector<HTMLElement>('.edition-map-artwork')
    if (!focus || !viewport || !header || !identity || !narrative || !artwork) return
    let cancelled = false
    let revision = 0
    let fittedLayout = ''
    focus.dataset.animate = String(visible && previousEdition.current !== null && previousEdition.current !== selected.id)
    previousEdition.current = visible ? selected.id : null
    focus.dataset.arrived = 'false'
    if (!visible) return
    const fitMap = () => {
      if (cancelled) return
      const rect = viewport.getBoundingClientRect()
      const headerPadding = Math.max(0, -parseFloat(getComputedStyle(header, '::before').bottom) || 0)
      const area = { left: 16, right: rect.width - 16, top: header.getBoundingClientRect().bottom - rect.top + headerPadding + (reference.headerGap ?? 12), bottom: Math.min(rect.height - 16, narrative.getBoundingClientRect().top - rect.top - 12) }
      const style = getComputedStyle(viewport)
      const center = parseFloat(style.getPropertyValue('--lamp-center-y')) || rect.height * 0.38
      const bottom = parseFloat(style.getPropertyValue('--lamp-bottom-y')) || rect.height * 0.56
      const lampScale = parseFloat(style.getPropertyValue('--finished-lamp-scale')) || 1
      const offsetValue = style.getPropertyValue('--finished-lamp-offset-y').trim()
      const offsetY = (parseFloat(offsetValue) || 0) * (offsetValue.endsWith('svh') ? rect.height / 100 : 1)
      const lampTop = center - (bottom - center) * lampScale + offsetY
      const relativeScale = 2 * (bottom - center) * lampScale / referenceLamp.height
      const desiredScale = reference.width * relativeScale / 420
      const desiredLeft = rect.width / 2 + (reference.x - referenceLamp.centerX) * relativeScale
      const desiredTop = lampTop + (reference.y - referenceLamp.top) * relativeScale
      let scale = Math.max(0.08, Math.min(desiredScale,
        (area.right - area.left) / (outlineBounds.right - outlineBounds.left),
        (area.bottom - area.top) / (outlineBounds.bottom - outlineBounds.top),
      ))
      let mapLeft = Math.max(area.left - outlineBounds.left * scale, Math.min(area.right - outlineBounds.right * scale, desiredLeft))
      let mapTop = Math.max(area.top - outlineBounds.top * scale, Math.min(area.bottom - outlineBounds.bottom * scale, desiredTop))
      if (rect.width <= 650) {
        const label = focus.querySelector<HTMLElement>(`.edition-map-location[data-location="${layoutId}"] .edition-map-location-label`)
        const labelWidth = label?.getBoundingClientRect().width || 60
        const labelInset = Math.max(40, labelWidth / 2 + 4)
        const anchorX = Math.max(area.left + labelInset, Math.min(area.right - labelInset, desiredLeft + point.x * desiredScale))
        const anchorY = Math.max(area.top + 20, Math.min(area.bottom - 36, desiredTop + point.y * desiredScale + Math.max(0, labelWidth - 44)))
        scale = Math.max(0.08, Math.min(scale,
          (anchorX - area.left) / Math.max(1, point.x - outlineBounds.left),
          (area.right - anchorX) / Math.max(1, outlineBounds.right - point.x),
          (anchorY - area.top) / Math.max(1, point.y - outlineBounds.top),
          (area.bottom - anchorY) / Math.max(1, outlineBounds.bottom - point.y),
        ))
        mapLeft = anchorX - point.x * scale
        mapTop = anchorY - point.y * scale
      }
      if (reference.aboveTitle) {
        const titleTop = identity.getBoundingClientRect().top - rect.top
        mapTop = Math.max(16 - outlineBounds.top * scale, Math.min(mapTop, titleTop - 16 - outlineBounds.bottom * scale))
      }
      if (selected.id === 'barmer') {
        mapLeft += 20
        mapTop += 20
      }
      const layout = [mapLeft, mapTop, scale].map((value) => value.toFixed(3)).join(':')
      if (layout === fittedLayout) return
      fittedLayout = layout
      const currentRevision = ++revision
      focus.dataset.arrived = 'false'
      focus.style.setProperty('--map-left', `${mapLeft}px`)
      focus.style.setProperty('--map-top', `${mapTop}px`)
      focus.style.setProperty('--map-width', `${scale * 420}px`)
      const animations = [...focus.getAnimations(), ...artwork.getAnimations()]
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        if (!cancelled && currentRevision === revision) focus.dataset.arrived = 'true'
      })
    }
    fitMap()
    const resize = new ResizeObserver(fitMap)
    resize.observe(viewport)
    resize.observe(header)
    resize.observe(identity)
    const framing = new MutationObserver(fitMap)
    framing.observe(viewport, { attributes: true, attributeFilter: ['style'] })
    return () => { cancelled = true; resize.disconnect(); framing.disconnect() }
  }, [artworkLayer, layoutId, point.x, point.y, reference, selected.id, visible])

  return (
    <section className="edition-browser" aria-label="Kaman editions" inert={!visible}>
    <div className="edition-identity">
    <h2 className="edition-title" aria-live="polite"><span>KAMAN</span><strong>{selected.name}</strong></h2>
    <div className="edition-selection" role="group" aria-label="Choose a Kaman edition" inert={!visible}>
      {editions.map((edition) => <button key={edition.id} className="edition-swatch" type="button" aria-label={`Select ${edition.name} edition`} aria-pressed={selected.id === edition.id} title={`${edition.name} edition`} style={{ '--edition-color': edition.color } as CSSProperties} onClick={() => onSelect(edition)} />)}
    </div>
    </div>
      {artworkLayer && createPortal(<div ref={mapFocus} className="edition-map-focus" style={mapStyle}>
        <div className="edition-map-artwork">
          <svg viewBox="0 0 420 320" className="edition-map-outline" role="img" aria-label={`Map of Rajasthan showing ${selected.name}`}><use href={`${rajasthanOutlineUrl}#rajasthan-boundary`} /></svg>
          {editions.map((edition) => {
            const location = mapPoint(edition.coordinates)
            const style = { '--marker-x': `${location.x / 420 * 100}%`, '--marker-y': `${location.y / 320 * 100}%`, '--marker-offset-x': `${markerOffsets[edition.id] ?? 0}px`, '--edition-color': edition.color } as CSSProperties
            return <button key={edition.id} className="edition-map-location" type="button" data-location={edition.id} data-selected={selected.id === edition.id} style={style} aria-label={`Select ${edition.name} on map`} aria-pressed={selected.id === edition.id} onClick={(event) => {
              if (!event.detail) { onSelect(edition); return }
              const rect = event.currentTarget.parentElement!.getBoundingClientRect()
              const click = { x: (event.clientX - rect.left) / rect.width * 420, y: (event.clientY - rect.top) / rect.height * 320 }
              const nearest = editions.reduce((closest, candidate) => {
                const before = mapPoint(closest.coordinates)
                const after = mapPoint(candidate.coordinates)
                before.x += (markerOffsets[closest.id] ?? 0) / rect.width * 420
                after.x += (markerOffsets[candidate.id] ?? 0) / rect.width * 420
                return Math.hypot(after.x - click.x, after.y - click.y) < Math.hypot(before.x - click.x, before.y - click.y) ? candidate : closest
              }, edition)
              onSelect(nearest)
            }}><svg className="edition-map-location-dot" viewBox="0 0 14 14" aria-hidden="true"><circle className="edition-map-location-ring" cx="7" cy="7" r="6" /><circle className="edition-map-location-center" cx="7" cy="7" r="3" /></svg><span className="edition-map-location-label" aria-hidden="true">{edition.name}</span></button>
          })}
        </div>
      </div>, artworkLayer)}
    </section>
  )
}