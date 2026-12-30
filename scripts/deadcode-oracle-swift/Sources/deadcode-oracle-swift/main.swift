import Foundation
import SwiftParser
import SwiftSyntax

struct Entry: Codable {
  let file: String
  let line: Int
  let name: String
}

struct Result: Codable {
  let root: String
  let files: Int
  let declarations: Int
  let functions: Int
  let privateFunctions: Int
  let universe: [Entry]
  let oracleDead: [Entry]
}

struct SourceFile {
  let relative: String
  let lineStarts: [Int]
}

func lineNumber(of offset: Int, in lineStarts: [Int]) -> Int {
  var low = 0
  var high = lineStarts.count - 1
  while low < high {
    let mid = (low + high + 1) / 2
    if lineStarts[mid] <= offset {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return low + 1
}

func lineStarts(of bytes: [UInt8]) -> [Int] {
  var starts = [0]
  for (index, byte) in bytes.enumerated() where byte == 10 {
    starts.append(index + 1)
  }
  return starts
}

func swiftFiles(under root: URL) -> [URL] {
  var result: [URL] = []
  let keys: [URLResourceKey] = [.isDirectoryKey, .isRegularFileKey]
  guard let enumerator = FileManager.default.enumerator(
    at: root,
    includingPropertiesForKeys: keys,
    options: [.skipsHiddenFiles]
  ) else {
    return result
  }
  for case let url as URL in enumerator {
    guard let values = try? url.resourceValues(forKeys: Set(keys)) else { continue }
    if values.isDirectory == true {
      let name = url.lastPathComponent
      if name == ".build" || name == "node_modules" {
        enumerator.skipDescendants()
      }
      continue
    }
    if values.isRegularFile == true && url.pathExtension == "swift" {
      result.append(url.standardizedFileURL)
    }
  }
  return result.sorted { $0.path < $1.path }
}

func isPrivateOrFileprivate(_ modifiers: DeclModifierListSyntax) -> Bool {
  for modifier in modifiers {
    let text = modifier.name.text
    if text == "private" || text == "fileprivate" {
      return true
    }
  }
  return false
}

func hasModifier(_ modifiers: DeclModifierListSyntax, _ name: String) -> Bool {
  for modifier in modifiers where modifier.name.text == name {
    return true
  }
  return false
}

let identifierPattern = try! NSRegularExpression(pattern: "^[A-Za-z_][A-Za-z0-9_]*$")

func isIdentifierName(_ text: String) -> Bool {
  let range = NSRange(text.startIndex..<text.endIndex, in: text)
  return identifierPattern.firstMatch(in: text, range: range) != nil
}

struct FileScan {
  var universe: [Entry] = []
  var functions = 0
  var declarations = 0
  /// Identifier token text → occurrences, with each declaration's own name token removed.
  var references: [String: Int] = [:]
}

func scan(_ node: Syntax, file: SourceFile, into scanResult: inout FileScan) {
  if let token = node.as(TokenSyntax.self) {
    // **Any identifier spelled like the name is a reference.** Generous on purpose: a mention, an overload and a
    // property accessor all keep a symbol alive, so the oracle under-reports deadness rather than over-reporting it.
    if case .identifier = token.tokenKind {
      scanResult.references[token.text, default: 0] += 1
    }
    return
  }

  if let function = node.as(FunctionDeclSyntax.self) {
    scanResult.functions += 1
    let name = function.name.text
    let isPrivate = isPrivateOrFileprivate(function.modifiers)
    let isOverride = hasModifier(function.modifiers, "override")
    let isOperator = !isIdentifierName(name)
    if isPrivate && !isOverride && !isOperator {
      let line = lineNumber(
        of: function.name.positionAfterSkippingLeadingTrivia.utf8Offset,
        in: file.lineStarts
      )
      scanResult.universe.append(Entry(file: file.relative, line: line, name: name))
    }
    // The declaration's own name is not a reference to itself.
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let type = node.as(ClassDeclSyntax.self) {
    let name = type.name.text
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let type = node.as(StructDeclSyntax.self) {
    let name = type.name.text
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let type = node.as(EnumDeclSyntax.self) {
    let name = type.name.text
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let type = node.as(ProtocolDeclSyntax.self) {
    let name = type.name.text
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let type = node.as(ActorDeclSyntax.self) {
    let name = type.name.text
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let type = node.as(TypeAliasDeclSyntax.self) {
    let name = type.name.text
    scanResult.references[name, default: 0] -= 1
    scanResult.declarations += 1
  } else if let variable = node.as(VariableDeclSyntax.self) {
    for binding in variable.bindings {
      if let pattern = binding.pattern.as(IdentifierPatternSyntax.self) {
        let name = pattern.identifier.text
        scanResult.references[name, default: 0] -= 1
        scanResult.declarations += 1
      }
    }
  }

  for child in node.children(viewMode: .sourceAccurate) {
    scan(child, file: file, into: &scanResult)
  }
}

func run() throws {
  var rootPath: String?
  var index = 1
  let arguments = CommandLine.arguments
  while index < arguments.count {
    if arguments[index] == "--root" && index + 1 < arguments.count {
      rootPath = arguments[index + 1]
      index += 2
    } else {
      index += 1
    }
  }
  guard let rootArgument = rootPath else {
    FileHandle.standardError.write(Data("usage: deadcode-oracle-swift --root <dir>\n".utf8))
    exit(2)
  }
  let root = URL(fileURLWithPath: rootArgument, isDirectory: true).standardizedFileURL
  let files = swiftFiles(under: root)
  var universe: [Entry] = []
  var oracleDead: [Entry] = []
  var declarations = 0
  var functions = 0
  var corpusReferences: [String: Int] = [:]

  for file in files {
    guard let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
    let relative = file.path.hasPrefix(root.path + "/")
      ? String(file.path.dropFirst(root.path.count + 1))
      : file.path
    let sourceFile = SourceFile(relative: relative, lineStarts: lineStarts(of: Array(text.utf8)))
    let tree = Parser.parse(source: text)
    var scanResult = FileScan()
    scan(Syntax(tree), file: sourceFile, into: &scanResult)
    for (name, count) in scanResult.references {
      corpusReferences[name, default: 0] += count
    }
    universe.append(contentsOf: scanResult.universe)
    declarations += scanResult.declarations
    functions += scanResult.functions
  }

  for entry in universe where (corpusReferences[entry.name] ?? 0) <= 0 {
    oracleDead.append(entry)
  }

  let result = Result(
    root: root.path,
    files: files.count,
    declarations: declarations,
    functions: functions,
    privateFunctions: universe.count,
    universe: universe,
    oracleDead: oracleDead
  )
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
  let data = try encoder.encode(result)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
}

try run()
