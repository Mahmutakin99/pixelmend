import Foundation

public enum HelperError: Error, Equatable {
    case invalidRequest
    case unsafePath
    case decodeFailed
    case encodeFailed
    case unsupported
}

/// Every file the helper reads or writes must sit directly inside the engine's private
/// session directory. Outputs are created exclusively, never through a symlink.
public struct SessionFiles: Sendable {
    public let root: URL

    public init(root: String) throws {
        let url = URL(fileURLWithPath: root).standardizedFileURL.resolvingSymlinksInPath()
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), isDirectory.boolValue else {
            throw HelperError.unsafePath
        }
        self.root = url
    }

    public func input(_ path: String) throws -> URL {
        let url = try contained(path)
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        guard attributes?[.type] as? FileAttributeType == .typeRegular else { throw HelperError.unsafePath }
        return url
    }

    public func output(_ path: String) throws -> URL {
        let url = try contained(path)
        let descriptor = open(url.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw HelperError.unsafePath }
        close(descriptor)
        return url
    }

    private func contained(_ path: String) throws -> URL {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard url.deletingLastPathComponent().resolvingSymlinksInPath().path == root.path,
              !url.lastPathComponent.hasPrefix(".") else { throw HelperError.unsafePath }
        return url
    }
}
