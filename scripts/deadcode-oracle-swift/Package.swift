// swift-tools-version:5.9
//
// **A third reader of Swift dead code, sharing nothing with the product or with SwiftLint.**
//
// `scripts/deadcode-oracle.py` walks CPython's `ast`, `scripts/deadcode-oracle-java.java` uses `javac`'s own Tree
// API, and `scripts/deadcode-oracle-kotlin.java` uses the Kotlin compiler's PSI. This is Swift's equivalent: the
// compiler's own parser (`SwiftParser` from `swift-syntax`), no type checker and no relation to the product's
// tree-sitter provider or to SwiftLint's SourceKit index.
//
// The question it asks is the decidable one every language in the measurement asks about its private declarations:
// **does this private or fileprivate function's name occur anywhere else in the package?** A private declaration has
// no consumer outside its file/module, so the corpus is the world; a name that occurs elsewhere is kept alive even
// when the occurrence is only a mention, which biases the oracle towards under-reporting deadness.
//
// Usage:
//   swift run -c release deadcode-oracle-swift --root <package-dir>
import PackageDescription

let package = Package(
  name: "deadcode-oracle-swift",
  dependencies: [
    .package(url: "https://github.com/swiftlang/swift-syntax.git", exact: "600.0.1"),
  ],
  targets: [
    .executableTarget(
      name: "deadcode-oracle-swift",
      dependencies: [
        .product(name: "SwiftParser", package: "swift-syntax"),
        .product(name: "SwiftSyntax", package: "swift-syntax"),
      ]
    ),
  ]
)
