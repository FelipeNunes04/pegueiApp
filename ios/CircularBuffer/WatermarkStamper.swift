import CoreGraphics
import CoreText
import CoreVideo
import Foundation

/// Burns the small "Gravado com PegueiApp" mark into every camera frame right
/// before it goes to the H.264 encoder, so every saved clip carries it.
///
/// Safety rules, because this runs on the recording path:
/// - It only blends a small rectangle in place (a few thousand pixels), never
///   the whole frame, so the per-frame cost stays well under a millisecond
///   even at 4K60.
/// - `stamp(_:)` checks everything (pixel format, size, plane layout, lock)
///   before writing a single byte. When anything is off it returns `false`
///   and the caller encodes the untouched frame: the mark can never drop,
///   delay or corrupt a recording.
/// - It is used only from the capture output's serial queue, so it needs no
///   locking.
///
/// Geometry: frames arrive in the back sensor's native landscape orientation
/// and the clip is displayed upright through the track transform set when
/// muxing (`CGAffineTransform(rotationAngle: .pi / 2)`, i.e. the upright
/// video is the raw frame rotated 90° clockwise). The mark is laid out in
/// upright coordinates (bottom-right corner) and mapped back into raw pixels,
/// so it always lands upright in the corner of the played-back video.
final class WatermarkStamper {
    /// Kill switch: `false` turns the mark off without touching the capture path.
    static let isEnabled = true

    /// Overall opacity of the mark (text and its shadow).
    static let opacity: CGFloat = 0.55

    let frameWidth: Int
    let frameHeight: Int
    let pixelFormat: OSType

    /// The mark's rectangle in raw (landscape) frame pixels. Always even, so
    /// it lines up with the 2x2 chroma blocks.
    let rawRect: (x: Int, y: Int, width: Int, height: Int)

    // Per raw pixel of `rawRect`, row-major: blend alpha (0-255) and the
    // mark's premultiplied luma in the frame's own range.
    private let lumaAlpha: [UInt8]
    private let lumaValue: [UInt8]
    // Per 2x2 block of `rawRect`: blend alpha toward neutral chroma (128).
    private let chromaAlpha: [UInt8]

    static func supports(pixelFormat: OSType) -> Bool {
        pixelFormat == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
            || pixelFormat == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    }

    /// Returns nil when the frame size or format can't carry the mark; the
    /// caller then keeps encoding untouched frames.
    init?(frameWidth: Int, frameHeight: Int, pixelFormat: OSType) {
        guard Self.supports(pixelFormat: pixelFormat),
              frameWidth >= 64, frameHeight >= 64,
              frameWidth % 2 == 0, frameHeight % 2 == 0
        else { return nil }

        // Upright video: width = raw height, height = raw width.
        let uprightWidth = frameHeight
        let uprightHeight = frameWidth
        guard let mark = Self.renderMark(uprightWidth: uprightWidth) else { return nil }

        let margin = Self.even(Double(uprightWidth) * 0.045)
        let markWidth = mark.width
        let markHeight = mark.height
        let u0 = uprightWidth - margin - markWidth
        let v0 = uprightHeight - margin - markHeight
        guard u0 >= 0, v0 >= 0 else { return nil }

        // Upright (u, v) -> raw (x, y): u = rawHeight - 1 - y, v = x.
        let rawX = v0
        let rawY = frameHeight - u0 - markWidth
        let rawW = markHeight
        let rawH = markWidth

        let videoRange = pixelFormat == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        let opacity = Self.opacity
        var lumaAlpha = [UInt8](repeating: 0, count: rawW * rawH)
        var lumaValue = [UInt8](repeating: 0, count: rawW * rawH)
        for ry in 0..<rawH {
            // raw row ry inside the rect -> upright column i (right to left).
            let i = (rawY + ry) // absolute raw y
            let uprightCol = frameHeight - 1 - i - u0
            for rx in 0..<rawW {
                let uprightRow = rx // v - v0, since v = x and x = rawX + rx
                let src = (uprightRow * markWidth + uprightCol) * 4
                // Premultiplied grey: R = G = B, so take R as the luma.
                // Round alpha first and derive the luma from the rounded
                // alpha, so the blend stays inside the frame's range
                // (16-235 for video range) at every edge pixel.
                let a = (Double(mark.pixels[src + 3]) * opacity).rounded()
                let c = min(a, (Double(mark.pixels[src]) * opacity).rounded())
                let value = videoRange ? (16.0 * a / 255.0 + c * 219.0 / 255.0) : c
                lumaAlpha[ry * rawW + rx] = UInt8(min(255, max(0, a)))
                lumaValue[ry * rawW + rx] = UInt8(min(255, max(0, value.rounded())))
            }
        }
        let chromaW = rawW / 2
        let chromaH = rawH / 2
        var chromaAlpha = [UInt8](repeating: 0, count: chromaW * chromaH)
        for cy in 0..<chromaH {
            for cx in 0..<chromaW {
                let p = (cy * 2) * rawW + cx * 2
                let sum = Int(lumaAlpha[p]) + Int(lumaAlpha[p + 1]) + Int(lumaAlpha[p + rawW]) + Int(lumaAlpha[p + rawW + 1])
                chromaAlpha[cy * chromaW + cx] = UInt8((sum + 2) / 4)
            }
        }

        self.frameWidth = frameWidth
        self.frameHeight = frameHeight
        self.pixelFormat = pixelFormat
        self.rawRect = (rawX, rawY, rawW, rawH)
        self.lumaAlpha = lumaAlpha
        self.lumaValue = lumaValue
        self.chromaAlpha = chromaAlpha
    }

    func matches(_ pixelBuffer: CVPixelBuffer) -> Bool {
        CVPixelBufferGetWidth(pixelBuffer) == frameWidth
            && CVPixelBufferGetHeight(pixelBuffer) == frameHeight
            && CVPixelBufferGetPixelFormatType(pixelBuffer) == pixelFormat
    }

    /// Blends the mark into `pixelBuffer` in place. Returns false, without
    /// writing anything, if the buffer isn't exactly what the mark was built for.
    @discardableResult
    func stamp(_ pixelBuffer: CVPixelBuffer) -> Bool {
        guard matches(pixelBuffer),
              CVPixelBufferIsPlanar(pixelBuffer),
              CVPixelBufferGetPlaneCount(pixelBuffer) == 2
        else { return false }
        guard CVPixelBufferLockBaseAddress(pixelBuffer, []) == kCVReturnSuccess else { return false }
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        guard let yBase = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0),
              let cBase = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 1),
              CVPixelBufferGetWidthOfPlane(pixelBuffer, 0) >= rawRect.x + rawRect.width,
              CVPixelBufferGetHeightOfPlane(pixelBuffer, 0) >= rawRect.y + rawRect.height,
              CVPixelBufferGetWidthOfPlane(pixelBuffer, 1) * 2 >= rawRect.x + rawRect.width,
              CVPixelBufferGetHeightOfPlane(pixelBuffer, 1) * 2 >= rawRect.y + rawRect.height
        else { return false }
        let yStride = CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)
        let cStride = CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 1)
        guard yStride >= rawRect.x + rawRect.width, cStride >= rawRect.x + rawRect.width else { return false }

        let y = yBase.assumingMemoryBound(to: UInt8.self)
        let c = cBase.assumingMemoryBound(to: UInt8.self)
        let (x0, y0, w, h) = rawRect

        lumaAlpha.withUnsafeBufferPointer { alpha in
            lumaValue.withUnsafeBufferPointer { value in
                for ry in 0..<h {
                    let row = y + (y0 + ry) * yStride + x0
                    let m = ry * w
                    for rx in 0..<w {
                        let a = Int(alpha[m + rx])
                        if a == 0 { continue }
                        let src = Int(row[rx])
                        row[rx] = UInt8((src * (255 - a) + Int(value[m + rx]) * 255 + 127) / 255)
                    }
                }
            }
        }
        // Interleaved CbCr at half resolution: pull toward neutral 128.
        let cw = w / 2
        chromaAlpha.withUnsafeBufferPointer { alpha in
            for cy in 0..<(h / 2) {
                let row = c + (y0 / 2 + cy) * cStride + x0
                let m = cy * cw
                for cx in 0..<cw {
                    let a = Int(alpha[m + cx])
                    if a == 0 { continue }
                    let cb = Int(row[cx * 2])
                    let cr = Int(row[cx * 2 + 1])
                    row[cx * 2] = UInt8((cb * (255 - a) + 128 * a + 127) / 255)
                    row[cx * 2 + 1] = UInt8((cr * (255 - a) + 128 * a + 127) / 255)
                }
            }
        }
        return true
    }

    // MARK: - Rendering

    struct Mark {
        let width: Int
        let height: Int
        /// Premultiplied RGBA, row-major, top row first (upright).
        let pixels: [UInt8]
    }

    /// Draws the mark upright: a small "Gravado com" over a bold "PegueiApp",
    /// right-aligned, white with a soft dark shadow so it stays readable on
    /// bright water or sky. No background box. Sized from the upright width.
    static func renderMark(uprightWidth: Int) -> Mark? {
        let W = CGFloat(uprightWidth)
        let bigSize = W * 0.034
        let smallSize = W * 0.022
        let shadowBlur = max(1, W * 0.006)
        let pad = Int(ceil(shadowBlur * 2))

        let white = CGColor(gray: 1, alpha: 1)
        func line(_ text: String, size: CGFloat, bold: Bool) -> CTLine {
            let base = CTFontCreateUIFontForLanguage(.system, size, nil)
                ?? CTFontCreateWithName("Helvetica" as CFString, size, nil)
            let font = bold ? (CTFontCreateCopyWithSymbolicTraits(base, size, nil, .boldTrait, .boldTrait) ?? base) : base
            let attrs: [NSAttributedString.Key: Any] = [
                NSAttributedString.Key(kCTFontAttributeName as String): font,
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): white,
            ]
            return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
        }
        let small = line("Gravado com", size: smallSize, bold: false)
        let big = line("PegueiApp", size: bigSize, bold: true)

        func metrics(_ l: CTLine) -> (width: CGFloat, ascent: CGFloat, descent: CGFloat) {
            var ascent: CGFloat = 0, descent: CGFloat = 0, leading: CGFloat = 0
            let width = CGFloat(CTLineGetTypographicBounds(l, &ascent, &descent, &leading))
            return (width, ascent, descent)
        }
        let s = metrics(small)
        let b = metrics(big)
        let gap = smallSize * 0.15
        let textWidth = max(s.width, b.width)
        let textHeight = s.ascent + s.descent + gap + b.ascent + b.descent

        let width = even(Double(ceil(textWidth)) + Double(pad * 2))
        let height = even(Double(ceil(textHeight)) + Double(pad * 2))
        guard width > 0, height > 0 else { return nil }

        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let drawn: Bool = pixels.withUnsafeMutableBytes { raw in
            guard let ctx = CGContext(
                data: raw.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            // CoreGraphics' origin is bottom-left; memory row 0 is the top row.
            ctx.setShadow(offset: .zero, blur: shadowBlur, color: CGColor(gray: 0, alpha: 0.6))
            let right = CGFloat(width - pad)
            let bigBaseline = CGFloat(pad) + b.descent
            ctx.textPosition = CGPoint(x: right - b.width, y: bigBaseline)
            CTLineDraw(big, ctx)
            let smallBaseline = bigBaseline + b.ascent + gap + s.descent
            ctx.textPosition = CGPoint(x: right - s.width, y: smallBaseline)
            CTLineDraw(small, ctx)
            return true
        }
        guard drawn else { return nil }
        // Keep it grey (R = G = B) so blending only needs luma and neutral chroma.
        for p in stride(from: 0, to: pixels.count, by: 4) {
            let grey = max(pixels[p], max(pixels[p + 1], pixels[p + 2]))
            pixels[p] = min(grey, pixels[p + 3])
            pixels[p + 1] = pixels[p]
            pixels[p + 2] = pixels[p]
        }
        return Mark(width: width, height: height, pixels: pixels)
    }

    static func even(_ value: Double) -> Int {
        let n = Int(value.rounded(.up))
        return n % 2 == 0 ? n : n + 1
    }
}
