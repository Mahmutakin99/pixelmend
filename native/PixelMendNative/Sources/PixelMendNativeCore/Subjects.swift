import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

public struct SubjectResult: Sendable, Equatable {
    public let instances: Int
    public let width: Int
    public let height: Int
}

private func writeGray(_ bytes: [UInt8], width: Int, height: Int, to url: URL) throws {
    let provider = CGDataProvider(data: Data(bytes) as CFData)!
    guard let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: width,
                              space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                              provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
          let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        throw HelperError.encodeFailed
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { throw HelperError.encodeFailed }
}

private func observe(_ input: URL) throws -> (VNInstanceMaskObservation, VNImageRequestHandler)? {
    let handler = VNImageRequestHandler(url: input, options: [:])
    let request = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([request])
    guard let observation = request.results?.first, !observation.allInstances.isEmpty else { return nil }
    return (observation, handler)
}

/// Soft foreground matte of every salient subject at full image resolution (0 = background).
public func subjectMatte(input: URL, output: URL) throws -> SubjectResult {
    guard let (observation, handler) = try observe(input) else { return SubjectResult(instances: 0, width: 0, height: 0) }
    let buffer = try observation.generateScaledMaskForImage(forInstances: observation.allInstances, from: handler)
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer), stride = CVPixelBufferGetBytesPerRow(buffer)
    guard let base = CVPixelBufferGetBaseAddress(buffer), CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_OneComponent32Float else { throw HelperError.decodeFailed }
    var bytes = [UInt8](repeating: 0, count: width * height)
    for y in 0..<height {
        let row = base.advanced(by: y * stride).assumingMemoryBound(to: Float.self)
        for x in 0..<width { bytes[y * width + x] = UInt8(max(0, min(255, (row[x] * 255).rounded()))) }
    }
    try writeGray(bytes, width: width, height: height, to: output)
    return SubjectResult(instances: observation.allInstances.count, width: width, height: height)
}

/// Per-pixel instance labels (0 = background, 1...n = subjects) at the model's mask resolution.
public func subjectInstances(input: URL, output: URL) throws -> SubjectResult {
    guard let (observation, _) = try observe(input) else { return SubjectResult(instances: 0, width: 0, height: 0) }
    let buffer = observation.instanceMask
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer), stride = CVPixelBufferGetBytesPerRow(buffer)
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { throw HelperError.decodeFailed }
    var bytes = [UInt8](repeating: 0, count: width * height)
    for y in 0..<height {
        let row = base.advanced(by: y * stride).assumingMemoryBound(to: UInt8.self)
        for x in 0..<width { bytes[y * width + x] = row[x] }
    }
    try writeGray(bytes, width: width, height: height, to: output)
    return SubjectResult(instances: observation.allInstances.count, width: width, height: height)
}
