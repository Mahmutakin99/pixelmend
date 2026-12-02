import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import PixelMendNativeCore

private func temporaryDirectory() throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url.resolvingSymlinksInPath()
}

private func writeHEIC(_ url: URL, width: Int, height: Int, orientation: Int) throws {
    let space = CGColorSpace(name: CGColorSpace.displayP3)!
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                            space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(CGColor(colorSpace: space, components: [1, 0, 0, 1])!)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.heic.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!, [kCGImagePropertyOrientation: orientation] as CFDictionary)
    #expect(CGImageDestinationFinalize(destination))
}

@Test func decodesHEICWithOrientationAndKeepsDisplayP3() throws {
    let root = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: root) }
    let files = try SessionFiles(root: root.path)
    let heic = root.appendingPathComponent("photo.heic")
    try writeHEIC(heic, width: 40, height: 20, orientation: 6)
    let decoded = try decodeToTIFF(input: files.input(heic.path), output: files.output(root.appendingPathComponent("photo.tiff").path))
    #expect(decoded == DecodedImage(width: 20, height: 40, hasAlpha: false))
    let tiff = CGImageSourceCreateWithURL(root.appendingPathComponent("photo.tiff") as CFURL, nil)!
    let image = CGImageSourceCreateImageAtIndex(tiff, 0, nil)!
    #expect(image.colorSpace?.name == CGColorSpace.displayP3)
}

@Test func rejectsPathsOutsideTheSessionAndExistingOutputs() throws {
    let root = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: root) }
    let files = try SessionFiles(root: root.path)
    #expect(throws: HelperError.unsafePath) { try files.output("/tmp/escape.tiff") }
    #expect(throws: HelperError.unsafePath) { try files.output(root.appendingPathComponent("../escape.tiff").path) }
    let existing = root.appendingPathComponent("taken.tiff")
    FileManager.default.createFile(atPath: existing.path, contents: Data())
    #expect(throws: HelperError.unsafePath) { try files.output(existing.path) }
    try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link.heic"), withDestinationURL: URL(fileURLWithPath: "/etc/hosts"))
    #expect(throws: HelperError.unsafePath) { try files.input(root.appendingPathComponent("link.heic").path) }
}

@Test func encodesHEICWithoutMetadata() throws {
    let root = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: root) }
    let files = try SessionFiles(root: root.path)
    let heic = root.appendingPathComponent("in.heic")
    try writeHEIC(heic, width: 32, height: 16, orientation: 1)
    _ = try decodeToTIFF(input: files.input(heic.path), output: files.output(root.appendingPathComponent("in.tiff").path))
    let out = root.appendingPathComponent("out.heic")
    try encodeHEIC(input: files.input(root.appendingPathComponent("in.tiff").path), output: files.output(out.path), quality: 0.8)
    let source = CGImageSourceCreateWithURL(out as CFURL, nil)!
    let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as! [CFString: Any]
    #expect(properties[kCGImagePropertyPixelWidth] as? Int == 32)
    #expect(properties[kCGImagePropertyGPSDictionary] == nil)
}

@Test func emptySceneHasNoSubjects() throws {
    let root = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: root) }
    let files = try SessionFiles(root: root.path)
    let heic = root.appendingPathComponent("flat.heic")
    try writeHEIC(heic, width: 64, height: 64, orientation: 1)
    let result = try subjectMatte(input: files.input(heic.path), output: files.output(root.appendingPathComponent("matte.png").path))
    #expect(result.instances == 0)
}
