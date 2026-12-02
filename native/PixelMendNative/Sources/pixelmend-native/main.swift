import Foundation
import PixelMendNativeCore

// JSON lines over stdio: {"id":1,"op":"decode","args":{...}} -> {"id":1,"ok":true,"result":{...}}.
// The engine owns this process: stdin EOF or 120 s without requests ends it.

let protocolVersion = 1
guard CommandLine.arguments.count == 2, let files = try? SessionFiles(root: CommandLine.arguments[1]) else {
    FileHandle.standardError.write(Data("usage: pixelmend-native <session-dir>\n".utf8))
    exit(64)
}

let idle = DispatchSource.makeTimerSource(queue: .global())
idle.setEventHandler { exit(0) }
func touch() { idle.schedule(deadline: .now() + 120) }
touch()
idle.resume()

func respond(_ value: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return }
    data.append(0x0A)
    FileHandle.standardOutput.write(data)
}

func handle(_ op: String, _ args: [String: Any]) throws -> [String: Any] {
    switch op {
    case "hello":
        return ["version": protocolVersion, "capabilities": ["decode": ["heic", "heif"], "encode": ["heic"], "subjects": true]]
    case "decode":
        guard let input = args["input"] as? String, let output = args["output"] as? String else { throw HelperError.invalidRequest }
        let decoded = try decodeToTIFF(input: files.input(input), output: files.output(output))
        return ["width": decoded.width, "height": decoded.height, "has_alpha": decoded.hasAlpha]
    case "encode":
        guard let input = args["input"] as? String, let output = args["output"] as? String,
              args["format"] as? String == "heic", let quality = args["quality"] as? Double else { throw HelperError.invalidRequest }
        try encodeHEIC(input: files.input(input), output: files.output(output), quality: quality)
        return [:]
    case "matte", "instances":
        guard let input = args["input"] as? String, let output = args["output"] as? String else { throw HelperError.invalidRequest }
        let source = try files.input(input), target = try files.output(output)
        let result = op == "matte" ? try subjectMatte(input: source, output: target) : try subjectInstances(input: source, output: target)
        return ["instances": result.instances, "width": result.width, "height": result.height]
    default:
        throw HelperError.unsupported
    }
}

while let line = readLine(strippingNewline: true) {
    touch()
    guard line.utf8.count <= 65_536,
          let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
          let id = object["id"] as? Int, let op = object["op"] as? String else {
        respond(["id": NSNull(), "ok": false, "error": ["code": "invalid_request"]])
        continue
    }
    if op == "shutdown" { respond(["id": id, "ok": true, "result": [:]]); exit(0) }
    do {
        let result = try autoreleasepool { try handle(op, object["args"] as? [String: Any] ?? [:]) }
        respond(["id": id, "ok": true, "result": result])
    } catch let error as HelperError {
        respond(["id": id, "ok": false, "error": ["code": "\(error)"]])
    } catch {
        respond(["id": id, "ok": false, "error": ["code": "failed"]])
    }
}
exit(0)
