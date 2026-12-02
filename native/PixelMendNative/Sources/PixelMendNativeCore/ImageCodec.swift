import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public struct DecodedImage: Sendable, Equatable {
    public let width: Int
    public let height: Int
    public let hasAlpha: Bool
}

/// Decode any ImageIO-readable photo (HEIC/HEIF and friends) to an 8-bit TIFF in the
/// image's own colour space. EXIF orientation is applied; the ICC profile is embedded,
/// so the engine's normal colour management handles Display P3 and others.
public func decodeToTIFF(input: URL, output: URL, maxPixels: Int = 200_000_000) throws -> DecodedImage {
    guard let source = CGImageSourceCreateWithURL(input as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
          CGImageSourceGetCount(source) > 0,
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, width * height <= maxPixels else {
        throw HelperError.decodeFailed
    }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: max(width, height),
        kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let oriented = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
        throw HelperError.decodeFailed
    }
    let space = oriented.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
    // Decoders may hand back an alpha-carrying buffer for opaque photos; trust the container.
    let alpha = (properties[kCGImagePropertyHasAlpha] as? Bool) ?? false
    let info = alpha ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue
    guard let context = CGContext(data: nil, width: oriented.width, height: oriented.height, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: space, bitmapInfo: info) else {
        throw HelperError.decodeFailed
    }
    context.draw(oriented, in: CGRect(x: 0, y: 0, width: oriented.width, height: oriented.height))
    guard let image = context.makeImage(),
          let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.tiff.identifier as CFString, 1, nil) else {
        throw HelperError.decodeFailed
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { throw HelperError.decodeFailed }
    return DecodedImage(width: image.width, height: image.height, hasAlpha: alpha)
}

/// Encode a decoded image file (PNG/TIFF written by the engine) to HEIC with the given
/// quality (0...1). Only pixels and the colour profile are written: no EXIF, GPS or XMP.
public func encodeHEIC(input: URL, output: URL, quality: Double) throws {
    guard (0...1).contains(quality),
          let source = CGImageSourceCreateWithURL(input as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.heic.identifier as CFString, 1, nil) else {
        throw HelperError.encodeFailed
    }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw HelperError.encodeFailed }
}
