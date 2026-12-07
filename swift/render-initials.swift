// Renders initials avatars as PNGs: a filled circle with the initials in white, placed so the
// glyphs' actual ink bounds (not the font's em box) are centred.
//
// Usage: render-initials <size-px> <text> <#rrggbb> <out.png> [<text> <#rrggbb> <out.png> ...]
// Prints one line per avatar: "ok <out.png>" or "error <out.png> <reason>". Exit 0 unless the
// arguments are malformed.
//
// Build: swiftc -O swift/render-initials.swift -o assets/render-initials

import AppKit
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

func parseColor(_ hex: String) -> CGColor? {
    let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
    guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return nil }
    return CGColor(
        srgbRed: CGFloat((value >> 16) & 0xFF) / 255,
        green: CGFloat((value >> 8) & 0xFF) / 255,
        blue: CGFloat(value & 0xFF) / 255,
        alpha: 1)
}

func isCJK(_ text: String) -> Bool {
    text.unicodeScalars.contains { scalar in
        switch scalar.value {
        case 0x3040...0x30FF, 0x3400...0x4DBF, 0x4E00...0x9FFF, 0xAC00...0xD7AF, 0xF900...0xFAFF,
            0x20000...0x2FA1F:
            return true
        default:
            return false
        }
    }
}

func render(text: String, color: CGColor, size px: Int, to path: String) -> String? {
    let side = CGFloat(px)
    guard
        let ctx = CGContext(
            data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return "cannot create bitmap" }

    ctx.setFillColor(color)
    ctx.fillEllipse(in: CGRect(x: 0, y: 0, width: side, height: side))

    // Same proportions as the SVG fallback: 26/64 for two letters, 30/64 for one.
    let fontSize = side * (text.count > 1 ? 26 : 30) / 64
    // The system UI font; Core Text's cascade list supplies PingFang etc. for CJK. Asking for
    // Simplified Chinese makes Han characters use PingFang SC rather than a Japanese face.
    // Semibold, like the SVG's font-weight 600. NSFont is toll-free bridged to CTFont.
    let font = NSFont.systemFont(ofSize: fontSize, weight: .semibold) as CTFont
    var attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(
            gray: 1, alpha: 1),
    ]
    if isCJK(text) {
        attributes[NSAttributedString.Key(kCTLanguageAttributeName as String)] = "zh-Hans"
    }
    let line = CTLineCreateWithAttributedString(
        NSAttributedString(string: text, attributes: attributes))

    // Ink bounds relative to the text origin (baseline-left), from the glyph outlines.
    let ink = CTLineGetImageBounds(line, ctx)
    guard !ink.isNull, ink.width > 0, ink.height > 0 else { return "no glyphs" }
    ctx.textPosition = CGPoint(x: side / 2 - ink.midX, y: side / 2 - ink.midY)
    CTLineDraw(line, ctx)

    guard let image = ctx.makeImage() else { return "cannot make image" }
    let url = URL(fileURLWithPath: path)
    guard
        let destination = CGImageDestinationCreateWithURL(
            url as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { return "cannot create \(path)" }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination) ? nil : "cannot write \(path)"
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 4, (args.count - 1) % 3 == 0, let px = Int(args[0]), px > 0, px <= 1024
else {
    FileHandle.standardError.write(
        "usage: render-initials <size-px> <text> <#rrggbb> <out.png> [...]\n".data(using: .utf8)!)
    exit(2)
}

for i in stride(from: 1, to: args.count, by: 3) {
    let (text, hex, out) = (args[i], args[i + 1], args[i + 2])
    guard !text.isEmpty, let color = parseColor(hex) else {
        print("error \(out) bad text or colour")
        continue
    }
    if let error = render(text: text, color: color, size: px, to: out) {
        print("error \(out) \(error)")
    } else {
        print("ok \(out)")
    }
}
