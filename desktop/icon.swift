// アプリのアイコンを描いて PNG に書き出す。使い方: icon <出力先> <一辺のピクセル数>
import AppKit

let out = CommandLine.arguments[1]
let px = Int(CommandLine.arguments[2])!
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                           hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let s = CGFloat(px) / 1024
let transform = NSAffineTransform()
transform.scale(by: s)
transform.concat()

let plate = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185)
NSGradient(starting: NSColor(red: 0.20, green: 0.21, blue: 0.27, alpha: 1), ending: NSColor(red: 0.07, green: 0.07, blue: 0.10, alpha: 1))!
    .draw(in: plate, angle: -90)

func stroke(_ points: [(CGFloat, CGFloat)]) {
    let p = NSBezierPath()
    p.move(to: NSPoint(x: points[0].0, y: points[0].1))
    points.dropFirst().forEach { p.line(to: NSPoint(x: $0.0, y: $0.1)) }
    p.lineWidth = 52
    p.lineCapStyle = .round
    p.lineJoinStyle = .round
    NSColor.white.setStroke()
    p.stroke()
}
stroke([(345, 660), (215, 512), (345, 364)])
stroke([(679, 660), (809, 512), (679, 364)])

// 中央のきらめき（glimmer）
let c = NSPoint(x: 512, y: 512), r: CGFloat = 190, k: CGFloat = 26
let star = NSBezierPath()
star.move(to: NSPoint(x: c.x, y: c.y + r))
for (x, y, cx, cy) in [(r, 0, k, k), (0, -r, k, -k), (-r, 0, -k, -k), (0, r, -k, k)] as [(CGFloat, CGFloat, CGFloat, CGFloat)] {
    let q = NSPoint(x: c.x + cx, y: c.y + cy)
    star.curve(to: NSPoint(x: c.x + x, y: c.y + y), controlPoint1: q, controlPoint2: q)
}
star.close()
NSGradient(starting: NSColor(red: 1.0, green: 0.86, blue: 0.45, alpha: 1), ending: NSColor(red: 0.98, green: 0.62, blue: 0.30, alpha: 1))!
    .draw(in: star, angle: -90)

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
