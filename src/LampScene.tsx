import { Component, memo, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js'
import type { SVGResult } from 'three/addons/loaders/SVGLoader.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { SavePass } from 'three/addons/postprocessing/SavePass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import lampUrl from './assets/lamp-optimized.bin?url'
import ArchitectureArches, { vectorLineWidth } from './ArchitectureArches'
import { archCurlEnd, archCurlStart, mobileOpeningWidth, vectorTiltEnd } from './architectureLayout'
import { createEditionTheme } from './editionTheme'

export type LampSceneProps = {
  progress: number
  entrance?: number
  lightOn: boolean
  reducedMotion: boolean
  baseInk?: string
  onReady?: () => void
}

const modelHeight = 3.2
const shadeStart = 1.55
const shadeRimHeight = 1.6
const printingStart = archCurlEnd
const printingEnd = 0.68
const internalColumnRadius = 0.9
const internalColumnTop = 1.9
const rimOutlines = new WeakMap<THREE.BufferGeometry, THREE.Vector3[]>()
const baseColor = new THREE.Color('#02144c')
const shadeColor = new THREE.Color('#f6f5f0')
const warmColor = new THREE.Color('#ffbf75')
const lampStartRotation = Math.PI * 0.75 - 0.24
const vectorRestRotation = Math.PI / 4
const assetBase = import.meta.env.BASE_URL

function printProgress(progress: number, reducedMotion: boolean) {
  if (reducedMotion) return 1
  const travel = THREE.MathUtils.clamp((progress - printingStart) / (printingEnd - printingStart), 0, 1)
  return travel * travel * (2.75 - 1.75 * travel)
}

function assemblyMotion(progress: number, reducedMotion: boolean) {
  if (reducedMotion) return { base: 1, shade: 1 }
  const travel = THREE.MathUtils.clamp((progress - printingEnd) / (0.9 - printingEnd), 0, 1)
  const drop = travel * (0.4 + travel * (2.2 - 1.6 * travel))
  return { base: drop, shade: drop }
}

function formation(progress: number, reducedMotion: boolean) {
  return {
    shade: printProgress(progress, reducedMotion),
    base: assemblyMotion(progress, reducedMotion).base,
  }
}

function printMotion(progress: number, reducedMotion: boolean) {
  const movement = reducedMotion ? 0 : Math.sin(THREE.MathUtils.smoothstep(progress, printingStart, 0.72) * Math.PI)
  const rotation = reducedMotion ? 1 : THREE.MathUtils.smootherstep(progress, printingStart, 0.9)
  return { rotationY: rotation * Math.PI * 1.25, zoom: 1 + movement * 0.08 }
}

function shadePose(progress: number, reducedMotion: boolean, width: number) {
  const focus = reducedMotion ? 0 : THREE.MathUtils.smootherstep(progress, 0.24, 0.48) * (1 - assemblyMotion(progress, false).shade)
  const scale = 1 + focus * (width <= 650 ? 0.12 : 0.48)
  return { scale, offsetY: (shadeStart + modelHeight) / 2 * (1 - scale) - focus * 0.28 }
}

function baseHeight(progress: number, reducedMotion: boolean, width: number) {
  const shade = shadePose(printingEnd, reducedMotion, width)
  const startingHeight = shadeStart * shade.scale + shade.offsetY
  return startingHeight * (1 - formation(progress, reducedMotion).base)
}

function graphicRotation(camera: THREE.Quaternion, tilt: number, rotation: THREE.Euler) {
  rotation.setFromQuaternion(camera, 'YXZ')
  return rotation.set(
    THREE.MathUtils.lerp(rotation.x + Math.PI / 2, 0, tilt),
    THREE.MathUtils.lerp(rotation.y, lampStartRotation, tilt),
    0, 'YXZ')
}

class LampLoader extends GLTFLoader {
  constructor(manager?: THREE.LoadingManager) {
    super(manager)
    this.setMeshoptDecoder(MeshoptDecoder)
  }

  load(url: string, onLoad: (gltf: GLTF) => void, onProgress?: (event: ProgressEvent) => void, onError?: (error: unknown) => void) {
    const loader = new THREE.FileLoader(this.manager).setResponseType('arraybuffer')
    loader.load(url, (data) => {
      const bytes = data as ArrayBuffer
      const decoded = typeof DecompressionStream !== 'undefined'
        ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
        : Promise.resolve().then(async () => {
          const { gunzipSync } = await import('fflate')
          const result = gunzipSync(new Uint8Array(bytes))
          return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength) as ArrayBuffer
        })
      decoded.then((buffer) => this.parse(buffer, '', onLoad, onError), onError)
    }, onProgress, onError)
  }
}

function rimGeometry(geometry: THREE.BufferGeometry) {
  const cached = rimOutlines.get(geometry)
  if (cached) return cached
  const perimeter = (geometry.userData.kamanRim as number[][]).map((point) => new THREE.Vector3(point[0], point[1], point[2]))
  rimOutlines.set(geometry, perimeter)
  return perimeter
}

function graphicGeometry(svg: SVGResult, model: THREE.BufferGeometry) {
  const shape = svg.paths.flatMap((path) => SVGLoader.createShapes(path))[0]
  const perimeter = shape.getSpacedPoints(720).slice(0, 720)
  const rim = rimGeometry(model)
  const positions = [0, 0, 0]
  const targetPositions = [0, 0, 0]
  const radii = [0]
  const coordinates = [0.5, 0.5]
  const indices: number[] = []
  for (let index = 0; index < perimeter.length; index++) {
    const point = perimeter[index]
    const horizontal = (point.x - 962) / 481
    const depth = (point.y - 962) / 481
    const angle = (Math.atan2(depth, horizontal) + Math.PI * 2) % (Math.PI * 2)
    const segment = angle / (Math.PI * 2) * rim.length
    const before = rim[Math.floor(segment) % rim.length]
    const after = rim[(Math.floor(segment) + 1) % rim.length]
    const radius = THREE.MathUtils.lerp(Math.hypot(before.x, before.z), Math.hypot(after.x, after.z), segment % 1)
    positions.push(horizontal, 0, depth)
    targetPositions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    radii.push(1)
    coordinates.push(point.x / 1924, point.y / 1924)
    indices.push(0, index + 1, (index + 1) % perimeter.length + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('rimPosition', new THREE.Float32BufferAttribute(targetPositions, 3))
  geometry.setAttribute('edgeRadius', new THREE.Float32BufferAttribute(radii, 1))
  geometry.setAttribute('graphicUv', new THREE.Float32BufferAttribute(coordinates, 2))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()
  return geometry
}

function createGraphicStroke(surface: THREE.BufferGeometry) {
  const closed = (attribute: THREE.BufferAttribute) => [...Array.from(attribute.array).slice(3), attribute.getX(1), attribute.getY(1), attribute.getZ(1)]
  const geometry = new LineGeometry().setPositions(closed(surface.getAttribute('position') as THREE.BufferAttribute))
  const rim = new LineGeometry().setPositions(closed(surface.getAttribute('rimPosition') as THREE.BufferAttribute))
  geometry.setAttribute('instanceRimStart', rim.getAttribute('instanceStart'))
  geometry.setAttribute('instanceRimEnd', rim.getAttribute('instanceEnd'))
  rim.dispose()
  const material = new LineMaterial({ color: '#02144c', linewidth: vectorLineWidth, transparent: true, depthWrite: true, alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  const tilt = { value: 0 }
  material.userData.guideTilt = tilt
  material.onBeforeCompile = (shader) => {
    shader.uniforms.guideTilt = tilt
    shader.vertexShader = `uniform float guideTilt; attribute vec3 instanceRimStart; attribute vec3 instanceRimEnd;\n` + shader.vertexShader
      .replace('vec4( instanceStart, 1.0 )', 'vec4( mix(instanceStart, instanceRimStart, guideTilt), 1.0 )')
      .replace('vec4( instanceEnd, 1.0 )', 'vec4( mix(instanceEnd, instanceRimEnd, guideTilt), 1.0 )')
    shader.fragmentShader = shader.fragmentShader.replaceAll('alpha = 1.0 - smoothstep', 'alpha *= 1.0 - smoothstep')
  }
  material.customProgramCacheKey = () => 'kaman-continuous-vector-stroke-v1'
  const stroke = new Line2(geometry, material)
  stroke.name = 'kaman-vector-rim-stroke'
  stroke.frustumCulled = false
  stroke.renderOrder = 2
  return stroke
}

function createGraphicMaterial(pattern: THREE.Texture) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide,
    uniforms: {
      graphicEntrance: { value: 0 },
      graphicFill: { value: 1 },
      graphicTilt: { value: 0 },
      graphicOpacity: { value: 1 },
      graphicInk: { value: new THREE.Color('#02144c') },
      motifTexture: { value: pattern },
    },
    vertexShader: `
      attribute vec3 rimPosition;
      attribute float edgeRadius;
      attribute vec2 graphicUv;
      uniform float graphicTilt;
      varying float vEdgeRadius;
      varying vec2 vGraphicUv;
      void main() {
        vEdgeRadius = edgeRadius;
        vGraphicUv = graphicUv;
        vec3 surface = mix(position, rimPosition, graphicTilt);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(surface, 1.0);
      }`,
    fragmentShader: `
      uniform float graphicEntrance;
      uniform float graphicFill;
      uniform float graphicOpacity;
      uniform vec3 graphicInk;
      uniform sampler2D motifTexture;
      varying float vEdgeRadius;
      varying vec2 vGraphicUv;
      float motifAt(vec2 tile) {
        vec2 motifUv = (tile - 0.5) / (50.1632 / 67.5) + 0.5;
        float withinTile = step(0.0, motifUv.x) * step(motifUv.x, 1.0) * step(0.0, motifUv.y) * step(motifUv.y, 1.0);
        return texture2D(motifTexture, motifUv).a * withinTile;
      }
      void main() {
        float fill = graphicFill;
        vec2 tile = fract(vGraphicUv * (1924.0 / 67.5));
        float motif = max(motifAt(tile), motifAt(fract(tile + 0.5))) * 0.10 * fill;
        vec3 displayInk = linearToOutputTexel(vec4(graphicInk, 1.0)).rgb;
        vec3 motifInk = mix(displayInk, vec3(1.0), motif);
        vec3 ink = sRGBTransferEOTF(vec4(motifInk, 1.0)).rgb;
        float opacity = fill * graphicOpacity;
        if (opacity <= 0.001) discard;
        gl_FragColor = vec4(ink, opacity);
        #include <colorspace_fragment>
      }`,
  })
}

function createPrintMaterial() {
  const uniforms = {
    printHeight: { value: -0.02 },
    printReveal: { value: 0 },
    baseReveal: { value: 0 },
    baseHeight: { value: shadeStart },
    shadeScale: { value: 1 },
    shadeOffsetY: { value: 0 },
    lampLight: { value: 0 },
    lampBase: { value: baseColor.clone() },
    lampShade: { value: shadeColor },
    lampWarm: { value: warmColor },
  }
  const material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.64,
    metalness: 0,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _lamp_part;\nvarying float vLampPart;\nvarying vec3 vLampPosition;\nuniform float baseHeight;\nuniform float shadeScale;\nuniform float shadeOffsetY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLampPosition = position;
        vLampPart = _lamp_part;
        if (_lamp_part < 0.5) {
          transformed /= shadeScale;
          transformed.y += (baseHeight - shadeOffsetY) / shadeScale;
        }`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLampPosition;
        varying float vLampPart;
        uniform float printHeight;
        uniform float printReveal;
        uniform float baseReveal;
        uniform float baseHeight;
        uniform float shadeScale;
        uniform float shadeOffsetY;
        uniform float lampLight;
        uniform vec3 lampBase;
        uniform vec3 lampShade;
        uniform vec3 lampWarm;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (vLampPart >= 0.5) {
          if (baseReveal < 0.999 && vLampPosition.y < ${internalColumnTop} && length(vLampPosition.xz) < ${internalColumnRadius}) discard;
          if (printReveal < 0.001 || vLampPosition.y > printHeight) discard;
        } else {
          if (baseReveal <= 0.0 || vLampPosition.y + baseHeight >= ${shadeStart} * shadeScale + shadeOffsetY) discard;
        }
        float shadeMask = vLampPart;
        float layerWave = 0.5 + 0.5 * cos(vLampPosition.y * 523.5988);
        float layerTint = mix(0.974, 1.0, layerWave);
        float printEdge = (1.0 - smoothstep(0.002, 0.022, printHeight - vLampPosition.y))
          * step(0.001, printReveal) * (1.0 - step(0.999, printReveal));`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 porcelain = mix(lampShade, lampWarm, lampLight * 0.12);
        diffuseColor.rgb *= mix(lampBase, porcelain, shadeMask) * layerTint;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.48, 0.68, shadeMask);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float distanceFromBulb = length((vLampPosition - vec3(0.0, 2.05, 0.0)) * vec3(1.0, 0.7, 1.0));
        float transmittedLight = exp(-distanceFromBulb * 1.05);
        vec3 transmittedColor = mix(vec3(1.0, 0.43, 0.12), vec3(1.0, 0.93, 0.75), transmittedLight);
        totalEmissiveRadiance += transmittedColor * lampLight * shadeMask * (0.16 + transmittedLight * transmittedLight * 6.8);
        float surfaceGlow = smoothstep(1.66, 1.95, vLampPosition.y) * (1.0 - smoothstep(2.7, 3.08, vLampPosition.y));
        totalEmissiveRadiance += transmittedColor * lampLight * shadeMask * surfaceGlow * (0.65 + transmittedLight * 0.75);
        totalEmissiveRadiance += lampWarm * printEdge * 0.12;`)
      .replace('#include <opaque_fragment>', `
        vec3 glowingSurface = outgoingLight / (vec3(1.0) + outgoingLight * 0.60);
        outgoingLight = mix(outgoingLight, glowingSurface, lampLight * shadeMask);
        #include <opaque_fragment>`)
  }
  material.customProgramCacheKey = () => '25four-assembly-v14'

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  })
  depthMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.printHeight = uniforms.printHeight
    shader.uniforms.printReveal = uniforms.printReveal
    shader.uniforms.baseReveal = uniforms.baseReveal
    shader.uniforms.baseHeight = uniforms.baseHeight
    shader.uniforms.shadeScale = uniforms.shadeScale
    shader.uniforms.shadeOffsetY = uniforms.shadeOffsetY
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _lamp_part;\nvarying float vLampPart;\nvarying float vPrintY;\nvarying float vPrintRadius;\nuniform float baseHeight;\nuniform float shadeScale;\nuniform float shadeOffsetY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPrintY = position.y;
        vPrintRadius = length(position.xz);
        vLampPart = _lamp_part;
        if (_lamp_part < 0.5) {
          transformed /= shadeScale;
          transformed.y += (baseHeight - shadeOffsetY) / shadeScale;
        }`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLampPart;\nvarying float vPrintY;\nvarying float vPrintRadius;\nuniform float printHeight;\nuniform float printReveal;\nuniform float baseReveal;\nuniform float baseHeight;\nuniform float shadeScale;\nuniform float shadeOffsetY;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (vLampPart >= 0.5) {
          if (baseReveal < 0.999 && vPrintY < ${internalColumnTop} && vPrintRadius < ${internalColumnRadius}) discard;
          if (printReveal < 0.001 || vPrintY > printHeight) discard;
        } else {
          if (baseReveal <= 0.0 || vPrintY + baseHeight >= ${shadeStart} * shadeScale + shadeOffsetY) discard;
        }`)
  }
  depthMaterial.customProgramCacheKey = () => '25four-assembly-depth-v12'
  return { material, depthMaterial, uniforms }
}

function StudioCamera({ progress, reducedMotion }: Pick<LampSceneProps, 'progress' | 'reducedMotion'>) {
  const camera = useThree((state) => state.camera)
  const renderer = useThree((state) => state.gl)
  const size = useThree((state) => state.size)
  const framing = useRef({ top: 72, bottom: 500, layoutHeight: 0, point: new THREE.Vector3(), baseZoom: 1.28, baseOffset: 0, fittedZoom: 1.28, fittedOffset: 0 })
  useLayoutEffect(() => {
    const viewport = renderer.domElement.closest('.experience-sticky')
    const narrative = viewport?.querySelector('.narrative')
    const header = viewport?.querySelector('.site-header')
    if (!viewport || !narrative || !header) return
    const style = getComputedStyle(narrative)
    const gap = parseFloat(style.getPropertyValue('--lamp-framing-gap'))
    const framingRatio = parseFloat(style.getPropertyValue('--lamp-framing-ratio'))
    const headerPadding = Math.max(0, -parseFloat(getComputedStyle(header, '::before').bottom) || 0)
    framing.current.layoutHeight = viewport.querySelector<HTMLElement>('.story-presentation')?.offsetHeight ?? size.height
    Object.assign(camera.userData, { layoutCoverHeight: viewport.querySelector<HTMLElement>('.landing')?.offsetHeight ?? size.height })
    framing.current.top = header.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top + headerPadding + 16
    framing.current.bottom = framing.current.layoutHeight * framingRatio - gap - 44 - 8
    const identity = viewport.querySelector<HTMLElement>('.edition-identity')
    if (identity && size.width <= 650 && framing.current.layoutHeight < 550) {
      framing.current.bottom = Math.min(framing.current.bottom, identity.offsetTop - 50)
    }
  }, [camera, renderer, size.width, size.height])
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return
    const layoutHeight = framing.current.layoutHeight || size.height
    const mobile = size.width <= 650
    const aspect = Math.min(size.width, 960) * (mobile ? 0.92 : 0.56) / Math.max(1, layoutHeight * (mobile ? 0.44 : 0.77))
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2)
    const distance = Math.max(3.6, 4.5 / aspect) / (2 * Math.tan(halfFov)) * 1.12 / (mobile ? 0.44 : 0.77)
    camera.position.set(distance * 0.23, 1.5 + distance * 0.18, distance * 0.957)
    camera.lookAt(0, 1.5, 0)
    camera.updateMatrixWorld()
    const compact = mobile && layoutHeight <= 700
    const desktopOffset = !mobile && layoutHeight <= 900 ? 0.06 : 0
    const baseZoom = compact ? 1.05 : mobile ? 1.15 : 1.28
    const baseOffset = layoutHeight * ((compact ? 0.15 : 0.10) + desktopOffset)
    Object.assign(camera, { zoom: baseZoom })
    camera.setViewOffset(size.width, layoutHeight, 0, baseOffset, size.width, size.height)
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    const fit = framing.current
    const bounds = [[0, 1.18], [shadeRimHeight, 2], [modelHeight, 0.51]]
    for (let sample = 0; sample < 32; sample++) {
      const angle = sample / 32 * Math.PI * 2
      for (const [height, radius] of bounds) {
        fit.point.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius).project(camera)
        const horizontal = (1 + fit.point.x) * size.width / 2
        const vertical = (1 - fit.point.y) * size.height / 2
        left = Math.min(left, horizontal)
        right = Math.max(right, horizontal)
        top = Math.min(top, vertical)
        bottom = Math.max(bottom, vertical)
      }
    }
    const fittedRadius = Math.max(size.width / 2 - left, right - size.width / 2)
    const scale = Math.min(1, (size.width - 32) / (2 * fittedRadius), Math.max(1, fit.bottom - fit.top - 8) / (bottom - top))
    const center = layoutHeight / 2 - baseOffset
    const fittedBottom = center + (bottom - center) * scale
    fit.baseZoom = baseZoom
    fit.baseOffset = baseOffset
    fit.fittedZoom = baseZoom * scale
    fit.fittedOffset = baseOffset + fittedBottom - fit.bottom + 4
    const fittedCenter = fit.bottom - 4 - (bottom - top) * scale / 2
    const viewport = renderer.domElement.closest<HTMLElement>('.experience-sticky')
    viewport?.style.setProperty('--lamp-center-y', `${fittedCenter}px`)
    viewport?.style.setProperty('--lamp-bottom-y', `${fit.bottom - 4}px`)
    left = Infinity
    right = -Infinity
    top = Infinity
    bottom = -Infinity
    const steps = reducedMotion ? 0 : 128
    for (let step = 0; step <= steps; step++) {
      const phase = reducedMotion ? 0.9 : THREE.MathUtils.lerp(printingStart, 0.9, step / steps)
      const assembly = assemblyMotion(phase, reducedMotion).base
      Object.assign(camera, { zoom: printMotion(phase, reducedMotion).zoom * THREE.MathUtils.lerp(baseZoom, fit.fittedZoom, assembly) })
      const offset = THREE.MathUtils.lerp(baseOffset, fit.fittedOffset, assembly)
      camera.setViewOffset(size.width, layoutHeight, 0, offset, size.width, size.height)
      const shade = shadePose(phase, reducedMotion, size.width)
      const reveal = formation(phase, reducedMotion)
      const printHeight = THREE.MathUtils.lerp(shadeRimHeight, modelHeight, reveal.shade)
      const base = baseHeight(phase, reducedMotion, size.width)
      for (let sample = 0; sample < 32; sample++) {
        const angle = sample / 32 * Math.PI * 2
        for (let edge = 0; edge < (reveal.base > 0 ? 4 : 2); edge++) {
          const height = edge === 0 ? shadeRimHeight * shade.scale + shade.offsetY
            : edge === 1 ? printHeight * shade.scale + shade.offsetY
              : edge === 2 ? base : shadeStart * shade.scale + shade.offsetY
          const radius = edge < 2 ? 2 * shade.scale : 1.18
          fit.point.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius).project(camera)
          const horizontal = (1 + fit.point.x) * size.width / 2
          const vertical = (1 - fit.point.y) * size.height / 2
          left = Math.min(left, horizontal)
          right = Math.max(right, horizontal)
          top = Math.min(top, vertical)
          bottom = Math.max(bottom, vertical)
        }
      }
    }
    const horizontalRadius = Math.max(size.width / 2 - left, right - size.width / 2)
    const safetyScale = Math.min(1, (size.width - 32) / (2 * horizontalRadius), Math.max(1, fit.bottom - fit.top - 8) / (bottom - top))
    const scaledTop = layoutHeight / 2 + (top - layoutHeight / 2) * safetyScale
    const scaledBottom = layoutHeight / 2 + (bottom - layoutHeight / 2) * safetyScale
    const shift = Math.max(0, fit.top + 4 - scaledTop) - Math.max(0, scaledBottom - fit.bottom + 4)
    fit.baseZoom *= safetyScale
    fit.baseOffset = baseOffset * safetyScale - shift
  }, [camera, renderer, size.width, size.height, reducedMotion])
  useFrame((state) => {
    const activeCamera = state.camera
    if (!(activeCamera instanceof THREE.PerspectiveCamera)) return
    const fit = framing.current
    const assembly = reducedMotion ? Number(progress >= 0.9) : assemblyMotion(progress, false).base
    const zoom = printMotion(progress, reducedMotion).zoom * THREE.MathUtils.lerp(fit.baseZoom, fit.fittedZoom, assembly)
    const offset = THREE.MathUtils.lerp(fit.baseOffset, fit.fittedOffset, assembly)
        const layoutHeight = fit.layoutHeight || state.size.height
        const aspect = state.size.width / layoutHeight
        if (activeCamera.zoom !== zoom || activeCamera.view?.offsetY !== offset || activeCamera.aspect !== aspect || activeCamera.view?.fullHeight !== layoutHeight) {
      activeCamera.zoom = zoom
      activeCamera.aspect = aspect
      activeCamera.setViewOffset(state.size.width, layoutHeight, 0, offset, state.size.width, state.size.height)
    }
  }, -2)
  return null
}

function StudioLights({ lightOn, reducedMotion }: Pick<LampSceneProps, 'lightOn' | 'reducedMotion'>) {
  const hemisphere = useRef<THREE.HemisphereLight>(null)
  const key = useRef<THREE.DirectionalLight>(null)
  const fill = useRef<THREE.DirectionalLight>(null)
  const rim = useRef<THREE.DirectionalLight>(null)
  useFrame((_, frameDelta) => {
    const delta = Math.min(frameDelta, 0.1)
    for (const [light, target] of [[hemisphere.current, lightOn ? 0.55 : 1.5], [key.current, lightOn ? 1.05 : 3], [fill.current, lightOn ? 0.45 : 1.8], [rim.current, lightOn ? 0.9 : 2.5]] as const) {
      if (light) light.intensity = reducedMotion ? target : THREE.MathUtils.damp(light.intensity, target, 4, delta)
    }
  })
  return <>
    <hemisphereLight ref={hemisphere} args={['#fffaf1', '#c4ccd9', 1.5]} />
    <directionalLight ref={key} position={[-1.8, 9, 3.5]} color="#fff7e8" intensity={3} castShadow
      shadow-mapSize={[512, 512]} shadow-camera-left={-4} shadow-camera-right={4}
      shadow-camera-top={5} shadow-camera-bottom={-3} shadow-camera-near={0.5}
            shadow-camera-far={18} shadow-bias={-0.0002} shadow-normalBias={0.015} shadow-radius={7} shadow-blurSamples={12} />
    <directionalLight ref={fill} position={[4, 3, 2]} color="#dce7ff" intensity={1.8} />
    <directionalLight ref={rim} position={[1, 5, -4]} color="#ffffff" intensity={2.5} />
  </>
}

function LampBloom() {
  const { gl, scene, camera, size } = useThree()
  const composer = useRef<EffectComposer>(null)
  const [background] = useState(() => new THREE.Color('#ffffff'))
  useLayoutEffect(() => {
    const previousColor = gl.getClearColor(new THREE.Color())
    const previousAlpha = gl.getClearAlpha()
    const previousToneMapping = gl.toneMapping
    gl.setClearColor(0x000000, 0)
    Object.assign(gl, { toneMapping: THREE.NoToneMapping })
    const effects = new EffectComposer(gl)
    const renderScene = new RenderPass(scene, camera)
    const source = new SavePass()
    const backdrop = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, backgroundColor: { value: background } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform vec3 backgroundColor; varying vec2 vUv; void main() { vec4 source = texture2D(tDiffuse, vUv); gl_FragColor = vec4(source.rgb + backgroundColor * (1.0 - source.a), 1.0); }',
    })
    backdrop.uniforms.backgroundColor.value = background
    backdrop.clear = true
    backdrop.material.depthWrite = false
    backdrop.material.depthTest = false
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.45, 1.05)
    const output = new OutputPass()
    const transparency = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, sceneTexture: { value: source.renderTarget.texture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform sampler2D sceneTexture; varying vec2 vUv; void main() { float alpha = texture2D(sceneTexture, vUv).a; vec3 color = clamp(texture2D(tDiffuse, vUv).rgb, 0.0, 1.0); gl_FragColor = vec4(max(color - vec3(1.0 - alpha), vec3(0.0)), alpha); }',
    })
    transparency.uniforms.sceneTexture.value = source.renderTarget.texture
    effects.addPass(renderScene)
    effects.addPass(source)
    effects.addPass(backdrop)
    effects.addPass(bloom)
    effects.addPass(output)
    effects.addPass(transparency)
    effects.setPixelRatio(gl.getPixelRatio())
    composer.current = effects
    return () => {
      composer.current = null
      effects.dispose()
      source.dispose()
      backdrop.dispose()
      bloom.dispose()
      output.dispose()
      transparency.dispose()
      gl.setClearColor(previousColor, previousAlpha)
      Object.assign(gl, { toneMapping: previousToneMapping })
    }
  }, [gl, scene, camera, background])
  useLayoutEffect(() => { composer.current?.setSize(size.width, size.height) }, [size.width, size.height])
  useFrame((state, delta) => {
    state.gl.setClearColor(0x000000, 0)
    if (composer.current) composer.current.render(delta)
    else state.gl.render(state.scene, state.camera)
  }, 1)
  return null
}

function PrintedLamp({ progress, entrance = 1, lightOn, reducedMotion, baseInk = '#02144c', onReady }: LampSceneProps) {
  const theme = createEditionTheme(baseInk)
  const getScene = useThree((state) => state.get)
  const invalidate = useThree((state) => state.invalidate)
  const source = useLoader(LampLoader, lampUrl)
  const svg = useLoader(SVGLoader, `${assetBase}kaman-hero-solid.svg`)
  const motif = useLoader(THREE.TextureLoader, `${assetBase}kaman-motif-white.svg`)
  const geometry = (source.scene.getObjectByProperty('isMesh', true) as THREE.Mesh).geometry
  const [surfaceGeometry] = useState(() => graphicGeometry(svg, geometry))
  const group = useRef<THREE.Group>(null)
  const mesh = useRef<THREE.Mesh>(null)
  const outline = useRef<THREE.Group>(null)
  const surface = useRef<THREE.Mesh>(null)
  const outlineMaterial = useRef<THREE.ShaderMaterial>(null)
  const graphicStroke = useRef<Line2>(null)
  const pointLight = useRef<THREE.PointLight>(null)
  const spillLight = useRef<THREE.PointLight>(null)
  const printing = useRef<ReturnType<typeof createPrintMaterial> | null>(null)
  const warmup = useRef<Promise<unknown> | null>(null)
  const [shadersReady, setShadersReady] = useState(false)
  const [warmupError, setWarmupError] = useState<unknown>(null)
  const notifyReady = useEffectEvent(() => onReady?.())
  const reveal = formation(progress, reducedMotion)
  const [pose] = useState(() => ({
    center: new THREE.Vector3(0, shadeRimHeight, 0),
    projected: new THREE.Vector3(),
    measure: new THREE.Vector3(),
    right: new THREE.Vector3(),
    offset: new THREE.Vector3(),
    orientation: new THREE.Euler(0, 0, 0, 'YXZ'),
    turn: new THREE.Quaternion(),
    targetOrientation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), lampStartRotation),
    upright: new THREE.Vector3(0, 1, 0),
  }))

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      const state = getScene()
      const compilation = state.gl.compileAsync(state.scene, state.camera)
      warmup.current = compilation
      compilation.then(() => {
        if (cancelled) return
        setShadersReady(true)
        notifyReady()
      }, (error: unknown) => { if (!cancelled) setWarmupError(error) })
    }, 0)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [getScene, geometry])

  useFrame((state) => {
    if (!printing.current) return
    const { uniforms } = printing.current
    const shade = shadePose(progress, reducedMotion, state.size.width)
    uniforms.printReveal.value = reveal.shade
    uniforms.baseReveal.value = reveal.base
    uniforms.baseHeight.value = baseHeight(progress, reducedMotion, state.size.width)
    uniforms.shadeScale.value = shade.scale
    uniforms.shadeOffsetY.value = shade.offsetY
    uniforms.printHeight.value = THREE.MathUtils.lerp(shadeRimHeight, modelHeight, uniforms.printReveal.value)
    uniforms.lampLight.value = Number(lightOn)
    if (group.current) {
      group.current.scale.setScalar(shade.scale)
      group.current.position.y = shade.offsetY
      group.current.rotation.z = 0
      const rotation = lampStartRotation + printMotion(progress, reducedMotion).rotationY
      group.current.rotation.y = rotation
    }
    if (mesh.current) mesh.current.visible = shadersReady && entrance >= 0.999 && (reducedMotion || progress > printingStart)
    if (outline.current && outlineMaterial.current) {
      const tilt = reducedMotion ? Number(entrance >= 1) : THREE.MathUtils.smootherstep(progress, archCurlStart, archCurlEnd)
      const profileTilt = reducedMotion ? Number(entrance >= 1) : THREE.MathUtils.smootherstep(progress, archCurlEnd, vectorTiltEnd)
      pose.projected.copy(pose.center).project(state.camera)
      pose.right.setFromMatrixColumn(state.camera.matrixWorld, 0)
      pose.measure.copy(pose.center).add(pose.right).project(state.camera)
      const pixelsPerUnit = Math.abs(pose.measure.x - pose.projected.x) * state.size.width / 2
      const layoutHeight = state.camera instanceof THREE.PerspectiveCamera ? state.camera.view?.fullHeight ?? state.size.height : state.size.height
      const coverHeight = typeof state.camera.userData.layoutCoverHeight === 'number' ? state.camera.userData.layoutCoverHeight : state.size.height
      const startWidth = state.size.width <= 650
        ? mobileOpeningWidth(window.innerWidth, coverHeight)
        : Math.max(window.innerWidth * 1.05, layoutHeight * 1.10)
      const startHorizontal = 0.5
      const startVertical = (layoutHeight * 0.18 + startWidth / 2) / state.size.height
      const startScale = startWidth / (4 * pixelsPerUnit)
      pose.offset.set(startHorizontal * 2 - 1, 1 - startVertical * 2, pose.projected.z).unproject(state.camera).sub(pose.center)
      outline.current.position.copy(pose.center).addScaledVector(pose.offset, 1 - entrance)
      const flatWidth = Math.min(window.innerWidth * 0.78, 610, layoutHeight * 0.74)
      const flatScale = flatWidth / (4 * pixelsPerUnit)
      const scale = THREE.MathUtils.lerp(startScale, THREE.MathUtils.lerp(flatScale, 1, tilt), entrance)
      outline.current.scale.setScalar(scale)
      outline.current.quaternion.setFromEuler(graphicRotation(state.camera.quaternion, 0, pose.orientation))
      pose.turn.setFromAxisAngle(pose.upright, vectorRestRotation * THREE.MathUtils.smootherstep(entrance, 0.08, 0.9))
      outline.current.quaternion.multiply(pose.turn).slerp(pose.targetOrientation, tilt)
      if (!reducedMotion && progress >= printingStart) {
        const shade = shadePose(progress, false, state.size.width)
        outline.current.position.set(0, shadeRimHeight * shade.scale + shade.offsetY, 0)
        outline.current.scale.setScalar(shade.scale)
        outline.current.quaternion.setFromAxisAngle(pose.upright, lampStartRotation + printMotion(progress, false).rotationY)
      }
      const graphic = outlineMaterial.current.uniforms
      const handoff = !shadersReady ? 0 : reducedMotion ? Number(entrance >= 1) : THREE.MathUtils.smoothstep(reveal.shade, 0.006, 0.06)
      graphic.graphicEntrance.value = entrance
      const opening = !reducedMotion && progress < 0.075
      graphic.graphicFill.value = opening ? 1 - THREE.MathUtils.smootherstep(entrance, 0.68, 0.88) : 1 - THREE.MathUtils.smoothstep(entrance, 0.48, 0.94)
      graphic.graphicTilt.value = profileTilt
      const architectureHandoff = Number(progress >= archCurlEnd)
      graphic.graphicOpacity.value = (1 - handoff) * architectureHandoff
      graphic.graphicInk.value.set(theme.ink).lerp(shadeColor, handoff)
      if (surface.current) surface.current.visible = graphic.graphicFill.value > 0.001
      if (graphicStroke.current) {
        graphicStroke.current.material.userData.guideTilt.value = profileTilt
        graphicStroke.current.material.opacity = graphic.graphicOpacity.value
        graphicStroke.current.material.color.copy(graphic.graphicInk.value)
        graphicStroke.current.material.resolution.set(state.size.width, state.size.height)
      }
      outline.current.visible = graphic.graphicOpacity.value > 0.001 && !(reducedMotion && entrance >= 1)
    }
    if (pointLight.current) pointLight.current.intensity = uniforms.lampLight.value * 7
    if (spillLight.current) spillLight.current.intensity = uniforms.lampLight.value * 9
  }, -1)

  useLayoutEffect(() => {
    if (!mesh.current || !surface.current || !outline.current) return
    const parent = outline.current
    const resources = createPrintMaterial()
    const graphic = createGraphicMaterial(motif)
    const stroke = createGraphicStroke(surfaceGeometry)
    parent.add(stroke)
    graphicStroke.current = stroke
    mesh.current.material = resources.material
    mesh.current.customDepthMaterial = resources.depthMaterial
    surface.current.material = graphic
    outlineMaterial.current = graphic
    printing.current = resources
    return () => {
      printing.current = null
      graphicStroke.current = null
      parent.remove(stroke)
      const release = () => {
        resources.material.dispose()
        resources.depthMaterial.dispose()
        graphic.dispose()
        stroke.geometry.dispose()
        stroke.material.dispose()
      }
      if (warmup.current) void warmup.current.then(release, release)
      else release()
      outlineMaterial.current = null
    }
  }, [motif, surfaceGeometry])

  useLayoutEffect(() => {
    printing.current?.uniforms.lampBase.value.set(baseInk)
    invalidate()
  }, [baseInk, motif, surfaceGeometry, invalidate])

  if (warmupError) throw warmupError

  return (
    <>
      <group ref={outline} position={[0, shadeRimHeight, 0]}>
        <mesh ref={surface} geometry={surfaceGeometry} dispose={null} renderOrder={2} />
      </group>
      <ArchitectureArches svg={svg} motif={motif} vector={outline} progress={progress} entrance={entrance} reducedMotion={reducedMotion} ink={baseInk} />
      <group ref={group} rotation={[0, lampStartRotation, 0]}>
        <mesh ref={mesh} geometry={geometry} visible={false} castShadow receiveShadow dispose={null} />
        <mesh position={[0, 2.05, 0]} visible={lightOn && entrance >= 1}>
          <sphereGeometry args={[0.13, 24, 16]} />
          <meshStandardMaterial color="#fff5da" emissive="#fff0c4" emissiveIntensity={1.8} />
        </mesh>
        <pointLight ref={pointLight} position={[0, 2.05, 0]} color="#ffca8a" intensity={0} distance={6} decay={2} />
        <pointLight ref={spillLight} position={[0, 1.35, 0.2]} color="#ffd5a1" intensity={0} distance={5} decay={2} />
      </group>
    </>
  )
}

function Ground({ progress, reducedMotion, lightOn }: Pick<LampSceneProps, 'progress' | 'reducedMotion' | 'lightOn'>) {
  const base = formation(progress, reducedMotion).base
  const presence = reducedMotion ? 1 : THREE.MathUtils.smootherstep(progress, 0.6, 0.7)
  const contact = presence * (0.25 + 0.75 * base)
  const spread = 1.45 - 0.45 * base
  const illumination = useRef<THREE.ShaderMaterial>(null)
  const [lightUniforms] = useState(() => ({ lampLight: { value: 0 } }))
  const [shadowViewport] = useState(() => new THREE.Vector2())
  useFrame((state) => {
    if (presence <= 0 && !lightOn) return
    shadowViewport.set(state.size.width * state.gl.getPixelRatio(), state.size.height * state.gl.getPixelRatio())
    if (!illumination.current) return
    const light = illumination.current.uniforms.lampLight
    light.value = Number(lightOn)
  })
  return (
    <group name="kaman-ground" visible={presence > 0 || lightOn}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.015, 0]} visible={base > 0} receiveShadow>
        <planeGeometry args={[30, 30]} />
        <shadowMaterial transparent opacity={0.12 * base * base} depthWrite={false} onBeforeCompile={(shader) => {
          shader.uniforms.shadowViewport = { value: shadowViewport }
          shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 shadowViewport;')
            .replace('#include <tonemapping_fragment>', 'vec2 shadowEdge = gl_FragCoord.xy / max(shadowViewport, vec2(1.0));\ngl_FragColor.a *= smoothstep(0.0, 0.12, shadowEdge.x) * smoothstep(0.0, 0.12, 1.0 - shadowEdge.x);\n#include <tonemapping_fragment>')
        }} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.012, 0]} visible={lightOn}>
        <planeGeometry args={[8, 8]} />
        <shaderMaterial ref={illumination} transparent depthWrite={false} uniforms={lightUniforms}
          vertexShader="varying vec2 vLightUv; void main() { vLightUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"
          fragmentShader="varying vec2 vLightUv; uniform float lampLight; void main() { vec2 distanceFromLamp = (vLightUv - 0.5) * vec2(1.0, 1.15); float pool = exp(-dot(distanceFromLamp, distanceFromLamp) * 14.0); float edge = max(abs(vLightUv.x - 0.5), abs(vLightUv.y - 0.5)); pool *= 1.0 - smoothstep(0.32, 0.49, edge); vec3 warmth = mix(vec3(1.0, 0.62, 0.25), vec3(1.0, 0.88, 0.68), pool); gl_FragColor = vec4(warmth, pool * lampLight * 0.55); }" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} scale={[spread, spread, 1]} visible={contact > 0}>
        <planeGeometry args={[3.5, 3.5]} />
        <shaderMaterial transparent depthWrite={false}
          uniforms={{ contactOpacity: { value: contact } }}
          vertexShader="varying vec2 vGroundUv; void main() { vGroundUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"
          fragmentShader="varying vec2 vGroundUv; uniform float contactOpacity; void main() { float radius = length((vGroundUv - 0.5) * 2.0); float shadow = exp(-radius * radius * 9.0) * (1.0 - smoothstep(0.65, 1.0, radius)); gl_FragColor = vec4(0.06, 0.075, 0.11, shadow * 0.2 * contactOpacity); }" />
      </mesh>
    </group>
  )
}

class PreviewBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onError() }
  render() { return this.state.failed ? null : this.props.children }
}

function PreviewFallback({ onRetry }: { onRetry: () => void }) {
  return (
    <div style={{ position: 'absolute', inset: '9% 0 38%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, background: '#fff' }}>
      <svg viewBox="0 0 240 240" width="200" height="200" role="img" aria-label="Kaman table lamp with a white shade and indigo base">
        <ellipse cx="120" cy="221" rx="60" ry="7" fill="#06164f" opacity="0.08" />
        <path d="M108 127 L132 127 L153 211 Q120 228 87 211 Z" fill="#06164f" />
        <path d="M106 35 Q120 29 134 35 Q150 90 207 131 Q174 149 151 139 Q120 153 89 139 Q66 149 33 131 Q90 90 106 35Z" fill="#f2f1eb" stroke="#deded8" />
        <ellipse cx="120" cy="35" rx="14" ry="4" fill="#e6e5dd" />
      </svg>
      <p role="status" style={{ margin: 0, color: '#59616b', fontSize: 13 }}>The 3D view couldn't load.</p>
      <button type="button" onClick={onRetry} style={{ border: '1px solid #d5d9df', borderRadius: 4, padding: '8px 12px', background: '#fff', color: '#06164f', font: 'inherit', fontSize: 13, cursor: 'pointer', pointerEvents: 'auto' }}>Try 3D again</button>
    </div>
  )
}

function supportsWebGL() {
  if (typeof document === 'undefined') return false
  try {
    const context = document.createElement('canvas').getContext('webgl2')
    if (!context) return false
    context.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

function SceneFrames({ active, ready, progress, entrance, lightOn, reducedMotion }: LampSceneProps & { active: boolean; ready: boolean }) {
  const invalidate = useThree((state) => state.invalidate)
  const renderer = useThree((state) => state.gl)
  const previousFrame = useRef({ progress: NaN, entrance: NaN, ready: false, reducedMotion, width: 0, height: 0 })
  useFrame((state) => {
    const previous = previousFrame.current
    if (previous.progress === progress && previous.entrance === entrance && previous.ready === ready && previous.reducedMotion === reducedMotion && previous.width === state.size.width && previous.height === state.size.height) return
    const refit = previous.ready !== ready || previous.reducedMotion !== reducedMotion || previous.width !== state.size.width || previous.height !== state.size.height
    previousFrame.current = { progress, entrance: entrance ?? 1, ready, reducedMotion, width: state.size.width, height: state.size.height }
    Object.assign(state.gl.shadowMap, { needsUpdate: (reducedMotion || progress > printingStart) && (refit || progress < 0.9 || previous.progress < 0.9) })
  })
  useEffect(() => {
    const previous = renderer.shadowMap.autoUpdate
    Object.assign(renderer.shadowMap, { autoUpdate: false })
    return () => { Object.assign(renderer.shadowMap, { autoUpdate: previous }) }
  }, [renderer])
  useEffect(() => {
    if (!active) return
    const settleUntil = performance.now() + (reducedMotion || progress <= printingStart ? 0 : 1400)
    let timer = 0
    const draw = () => {
      invalidate()
      if (performance.now() < settleUntil) timer = window.setTimeout(draw, 1000 / 30)
    }
    draw()
    return () => clearTimeout(timer)
  }, [active, ready, progress, entrance, lightOn, reducedMotion, renderer, invalidate])
  return null
}

export default memo(function LampScene({ progress, entrance = 1, lightOn, reducedMotion, baseInk = '#02144c', onReady }: LampSceneProps) {
  const container = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(() => !document.hidden)
  const [ready, setReady] = useState(false)
  const [webglAvailable, setWebglAvailable] = useState(supportsWebGL)
  const [unavailable, setUnavailable] = useState(!webglAvailable)
  const [attempt, setAttempt] = useState(0)
  const notified = useRef(false)
  const safeProgress = Number.isFinite(progress) ? THREE.MathUtils.clamp(progress, 0, 1) : 0

  useEffect(() => {
    if (!container.current) return
    let visible = true
    const update = () => setActive(visible && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update() })
    observer.observe(container.current)
    document.addEventListener('visibilitychange', update)
    update()
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update) }
  }, [])

  useEffect(() => {
    if (!ready || notified.current || !onReady) return
    notified.current = true
    onReady()
  }, [ready, onReady])

  return (
    <div ref={container} data-lamp-progress={safeProgress.toFixed(4)} data-lamp-loaded={ready}
      data-render-active={active}
      data-outline-owner="single-svg-surface" data-architecture-join={THREE.MathUtils.smootherstep(safeProgress, 0.075, archCurlEnd).toFixed(4)} data-entrance={entrance.toFixed(4)}
      data-graphic-fill={(1 - (!reducedMotion && safeProgress < 0.075 ? THREE.MathUtils.smootherstep(entrance, 0.68, 0.88) : THREE.MathUtils.smoothstep(entrance, 0.48, 0.94))).toFixed(4)}
      data-lamp-state={unavailable ? 'unavailable' : ready ? 'ready' : 'loading'}
      data-lamp-reveal={formation(safeProgress, reducedMotion).shade.toFixed(4)}
      data-shade-reveal={formation(safeProgress, reducedMotion).shade.toFixed(4)}
      data-base-reveal={formation(safeProgress, reducedMotion).base.toFixed(4)}
      data-base-height={baseHeight(safeProgress, reducedMotion, window.innerWidth).toFixed(4)}
      data-print-rotation={printMotion(safeProgress, reducedMotion).rotationY.toFixed(4)}
      data-print-axis="upright"
      data-print-zoom={printMotion(safeProgress, reducedMotion).zoom.toFixed(4)}
      data-lamp-light={lightOn ? 'on' : 'off'}
      data-lamp-color={baseInk}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 200 }}>
      {webglAvailable && <PreviewBoundary key={attempt} onError={() => setUnavailable(true)}>
        <Canvas aria-hidden="true" frameloop={active ? 'demand' : 'never'} resize={{ scroll: false, offsetSize: true }} shadows={{ type: THREE.VSMShadowMap }} dpr={[1, safeProgress < printingStart ? 2 : 1.25]}
          style={{ position: 'absolute', top: 0, left: '50%', width: '100vw', height: '100%', transform: 'translateX(-50%)', pointerEvents: 'none' }}
          camera={{ position: [2, 3, 8], fov: 32, near: 0.1, far: 80 }}
          gl={{ antialias: true, alpha: true, powerPreference: 'default' }}
          onCreated={({ gl }) => {
            gl.setClearColor(0x000000, 0)
            gl.domElement.setAttribute('aria-hidden', 'true')
            gl.domElement.addEventListener('webglcontextlost', (event) => {
              event.preventDefault()
              setUnavailable(true)
            }, { once: true })
          }}>
          <StudioCamera progress={safeProgress} reducedMotion={reducedMotion} />
          <SceneFrames active={active} ready={ready} progress={safeProgress} entrance={entrance} lightOn={lightOn} reducedMotion={reducedMotion} />
          <StudioLights lightOn={lightOn} reducedMotion={reducedMotion} />
          <Suspense fallback={null}>
            <PrintedLamp progress={safeProgress} entrance={entrance} lightOn={lightOn} reducedMotion={reducedMotion} baseInk={baseInk} onReady={() => setReady(true)} />
          </Suspense>
          <Ground progress={safeProgress} reducedMotion={reducedMotion} lightOn={lightOn} />
          {lightOn && <LampBloom />}
        </Canvas>
      </PreviewBoundary>}
      {unavailable && <PreviewFallback onRetry={() => {
        const supported = supportsWebGL()
        useLoader.clear(LampLoader, lampUrl)
        setReady(false)
        setUnavailable(!supported)
        setWebglAvailable(supported)
        notified.current = false
        setAttempt((value) => value + 1)
      }} />}
      {!ready && !unavailable && <div role="status" style={{ position: 'absolute', left: 0, right: 0, bottom: '12%', textAlign: 'center', color: '#747b84', fontSize: 12, pointerEvents: 'none' }}>Loading 3D model...</div>}
    </div>
  )
})