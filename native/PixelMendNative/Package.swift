// swift-tools-version:6.0
import PackageDescription

// Mac-only accelerations for PixelMend's cross-platform engine. The engine treats a
// missing or failing helper as "feature unavailable", never as an application error.
let package = Package(
    name: "PixelMendNative",
    platforms: [.macOS(.v15)],
    products: [.executable(name: "pixelmend-native", targets: ["pixelmend-native"])],
    targets: [
        .target(name: "PixelMendNativeCore", path: "Sources/PixelMendNativeCore"),
        .executableTarget(name: "pixelmend-native", dependencies: ["PixelMendNativeCore"], path: "Sources/pixelmend-native"),
        .testTarget(name: "PixelMendNativeTests", dependencies: ["PixelMendNativeCore"], path: "Tests/PixelMendNativeTests"),
    ]
)
