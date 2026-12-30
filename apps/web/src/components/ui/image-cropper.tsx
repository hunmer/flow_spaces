"use client"

import React from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/base/buttons/button"
import ReactCrop, {
  centerCrop,
  makeAspectCrop,
  type Crop,
  convertToPixelCrop,
} from "react-image-crop"
import "react-image-crop/dist/ReactCrop.css"

type ImageCropperProps = {
  src: string
  aspect: number | undefined
  onCancel: () => void
  circularCrop?: boolean
  maxSize?: number
  onError?: () => void
} & (
  | { onCropComplete: (dataUrl: string) => void; onCropCanvas?: never }
  | { onCropCanvas: (canvas: HTMLCanvasElement) => void; onCropComplete?: never }
)

export function ImageCropper(props: ImageCropperProps) {
  const { src, aspect, onCancel, circularCrop = aspect === 1, maxSize = Infinity } = props
  const t = useTranslations("settings")
  const imgRef = React.useRef<HTMLImageElement>(null)
  const [crop, setCrop] = React.useState<Crop>()

  function handleCrop() {
    const image = imgRef.current
    if (!image || !crop?.width || !crop.height) return
    // Store percentages so the selection survives a dialog resize.
    const rect = convertToPixelCrop(crop, image.naturalWidth, image.naturalHeight)
    const scale = Math.min(1, maxSize / Math.max(rect.width, rect.height))
    const canvas = document.createElement("canvas")
    const w = Math.max(1, Math.round(rect.width * scale))
    const h = aspect === 1 ? w : Math.max(1, Math.round(rect.height * scale))
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext("2d")
    if (!ctx) return props.onError?.()
    ctx.imageSmoothingQuality = "high"
    if (circularCrop) {
      ctx.beginPath()
      ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, 2 * Math.PI)
      ctx.clip()
    }
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, w, h)
    if (props.onCropCanvas) props.onCropCanvas(canvas)
    else props.onCropComplete(canvas.toDataURL("image/png"))
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <ReactCrop
        crop={crop}
        onChange={(_, percentCrop) => setCrop(percentCrop)}
        aspect={aspect}
        circularCrop={circularCrop}
        className="max-h-[60vh]"
      >
        <img
          ref={imgRef}
          alt="Crop"
          src={src}
          onLoad={({ currentTarget: image }) => {
            const { naturalWidth: width, naturalHeight: height } = image
            const initialWidth = aspect === 1 && !circularCrop ? 100 : 50
            const initial = makeAspectCrop({ unit: "%", width: initialWidth }, aspect ?? 1, width, height)
            setCrop(centerCrop(initial, width, height))
          }}
          onError={props.onError}
          className="max-h-[60vh] max-w-full"
        />
      </ReactCrop>
      <div className="flex gap-2 w-full justify-end">
        <Button variant="secondary" onClick={onCancel}>{t("cancel")}</Button>
        <Button disabled={!crop?.width || !crop.height} onClick={handleCrop}>{t("save")}</Button>
      </div>
    </div>
  )
}
