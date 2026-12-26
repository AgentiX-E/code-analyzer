// A third reader of "is this private method used anywhere", for the dead-code measurement on Java.
//
// **The product's reachability pass and every competitor's detector answer the same question and share nothing with
// this file**: this one parses the corpus with the JDK's own compiler (`JavacTask.parse`, no attribution) and asks one
// mechanical question of each private method — **does the name occur anywhere in the corpus other than where it is
// declared**. An identifier, a member select, a method reference and a word inside a string literal all count as an
// occurrence, because any of them could be the reference a static tool did not model.
//
// **The universe is private methods on purpose.** A public method may be the API; a private one has no consumer
// outside its class, so the corpus is the world and the question is decidable. Two exemption classes keep the oracle
// from calling the language's own machinery dead:
//
//   * **Serialization hooks** (`readObject`, `writeObject`, `readResolve`, `writeReplace`, `readObjectNoData`,
//     `readExternal`, `writeExternal`) are invoked reflectively by `ObjectInputStream` / `ObjectOutputStream`; a class
//     that never writes their names is a class working correctly. `finalize` is invoked by the collector.
//   * **Private constructors** are not methods; javac names them `<init>` and they are excluded by that name.
//
// Usage:  java scripts/deadcode-oracle-java.java --root <package dir> [--out report.json]
//
// **Single-file source launch, so the runner needs nothing but a JDK.** The file has no dependencies beyond
// `jdk.compiler`, which is the compiler the launcher itself is running.

import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.LineMap;
import com.sun.source.tree.LiteralTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.Trees;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import javax.lang.model.element.Modifier;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticListener;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;

public final class DeadcodeOracleJava {
  /** Reflective entry points the runtime or the language invokes without a call site. */
  private static final Set<String> HOOKS = Set.of(
      "readObject",
      "writeObject",
      "readObjectNoData",
      "readResolve",
      "writeReplace",
      "readExternal",
      "writeExternal",
      "finalize");

  private static final Pattern WORD = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*");

  private record Definition(String file, long line, String name) {}

  private static final class Occurrences extends TreeScanner<Void, Void> {
    private final Map<String, Integer> counts;
    private final SourcePositions positions;
    private final CompilationUnitTree unit;

    Occurrences(Map<String, Integer> counts, SourcePositions positions, CompilationUnitTree unit) {
      this.counts = counts;
      this.positions = positions;
      this.unit = unit;
    }

    private void count(String name) {
      counts.merge(name, 1, Integer::sum);
    }

    @Override
    public Void visitIdentifier(IdentifierTree node, Void unused) {
      count(node.getName().toString());
      return super.visitIdentifier(node, unused);
    }

    @Override
    public Void visitMemberSelect(MemberSelectTree node, Void unused) {
      count(node.getIdentifier().toString());
      return super.visitMemberSelect(node, unused);
    }

    @Override
    public Void visitLiteral(LiteralTree node, Void unused) {
      if (node.getValue() instanceof String text) {
        Matcher words = WORD.matcher(text);
        while (words.find()) count(words.group());
      }
      return super.visitLiteral(node, unused);
    }
  }

  private static Map<String, Integer> occurrences(
      JavacTask task, List<CompilationUnitTree> units, Trees trees) {
    Map<String, Integer> counts = new LinkedHashMap<>();
    for (CompilationUnitTree unit : units) {
      unit.accept(new Occurrences(counts, trees.getSourcePositions(), unit), null);
    }
    return counts;
  }

  private static List<Definition> definitions(
      List<CompilationUnitTree> units, Trees trees, Path root) {
    List<Definition> found = new ArrayList<>();
    for (CompilationUnitTree unit : units) {
      String relative = root.relativize(Paths.get(unit.getSourceFile().toUri())).toString();
      relative = relative.replace('\\', '/');
      LineMap lines = unit.getLineMap();
      String file = relative;
      unit.accept(
          new TreeScanner<Void, Void>() {
            @Override
            public Void visitMethod(MethodTree node, Void unused) {
              String name = node.getName().toString();
              if (node.getModifiers().getFlags().contains(Modifier.PRIVATE)
                  && !name.startsWith("<")
                  && !name.startsWith("lambda$")
                  && !name.startsWith("access$")
                  && !HOOKS.contains(name)) {
                long position = trees.getSourcePositions().getStartPosition(unit, node);
                long line = position < 0 ? 0 : lines.getLineNumber(position);
                found.add(new Definition(file, line, name));
              }
              return super.visitMethod(node, unused);
            }
          },
          null);
    }
    found.sort(Comparator.comparing(Definition::file).thenComparingLong(Definition::line));
    return found;
  }

  private static String escape(String text) {
    StringBuilder out = new StringBuilder(text.length() + 2);
    out.append('"');
    for (int index = 0; index < text.length(); index++) {
      char current = text.charAt(index);
      switch (current) {
        case '"' -> out.append("\\\"");
        case '\\' -> out.append("\\\\");
        case '\n' -> out.append("\\n");
        case '\r' -> out.append("\\r");
        case '\t' -> out.append("\\t");
        default -> {
          if (current < 0x20) out.append(String.format("\\u%04x", (int) current));
          else out.append(current);
        }
      }
    }
    return out.append('"').toString();
  }

  private static String entry(Definition definition) {
    return "{"
        + "\"file\": "
        + escape(definition.file())
        + ", \"line\": "
        + definition.line()
        + ", \"name\": "
        + escape(definition.name())
        + "}";
  }

  public static void main(String[] arguments) throws IOException {
    String rootArgument = null;
    String outArgument = null;
    for (int index = 0; index < arguments.length; index++) {
      if (arguments[index].equals("--root") && index + 1 < arguments.length) {
        rootArgument = arguments[++index];
      } else if (arguments[index].equals("--out") && index + 1 < arguments.length) {
        outArgument = arguments[++index];
      }
    }
    if (rootArgument == null) {
      System.err.println("error: --root is required");
      System.exit(1);
    }
    Path root = Paths.get(rootArgument).toAbsolutePath().normalize();
    if (!Files.isDirectory(root)) {
      System.err.println("error: " + root + " is not a directory");
      System.exit(1);
    }

    List<Path> sources = new ArrayList<>();
    try (Stream<Path> walk = Files.walk(root)) {
      walk.filter(Files::isRegularFile)
          .filter((path) -> path.getFileName().toString().endsWith(".java"))
          .sorted()
          .forEach(sources::add);
    }

    JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
    if (compiler == null) {
      System.err.println("error: no system Java compiler (the oracle needs a JDK, not a JRE)");
      System.exit(1);
    }
    Map<String, Integer> counts = new LinkedHashMap<>();
    List<Definition> found = new ArrayList<>();
    try (StandardJavaFileManager manager =
        compiler.getStandardFileManager(null, null, StandardCharsets.UTF_8)) {
      DiagnosticListener<JavaFileObject> silent = (diagnostic) -> {
        if (diagnostic.getKind() == Diagnostic.Kind.ERROR) {
          // **A file the parser cannot read is not evidence about the names in it**, so it is reported as skipped
          // through stderr rather than counted as containing nothing.
          System.err.println("skipped: " + diagnostic);
        }
      };
      Iterable<? extends JavaFileObject> objects = manager.getJavaFileObjectsFromPaths(sources);
      JavacTask task =
          (JavacTask)
              compiler.getTask(
                  null,
                  manager,
                  silent,
                  List.of("-proc:none", "--release", "17"),
                  null,
                  objects);
      List<CompilationUnitTree> units = new ArrayList<>();
      for (CompilationUnitTree unit : task.parse()) units.add(unit);
      Trees trees = Trees.instance(task);
      counts = occurrences(task, units, trees);
      found = definitions(units, trees, root);

      List<Definition> dead = new ArrayList<>();
      for (Definition definition : found) {
        if (counts.getOrDefault(definition.name(), 0) == 0) dead.add(definition);
      }

      StringBuilder json = new StringBuilder();
      json.append("{\n");
      json.append("  \"corpus\": ").append(escape(root.toString())).append(",\n");
      json.append("  \"files\": ").append(sources.size()).append(",\n");
      json.append("  \"privateMethods\": ").append(found.size()).append(",\n");
      json.append("  \"oracleDead\": [\n");
      for (int index = 0; index < dead.size(); index++) {
        json.append("    ").append(entry(dead.get(index)));
        json.append(index + 1 < dead.size() ? ",\n" : "\n");
      }
      json.append("  ],\n");
      json.append("  \"universe\": [\n");
      for (int index = 0; index < found.size(); index++) {
        json.append("    ").append(entry(found.get(index)));
        json.append(index + 1 < found.size() ? ",\n" : "\n");
      }
      json.append("  ]\n}\n");

      if (outArgument != null) {
        Files.writeString(Paths.get(outArgument), json.toString(), StandardCharsets.UTF_8);
        System.out.println(
            dead.size() + " private methods nothing in the corpus names -> " + outArgument);
      } else {
        System.out.print(json);
      }
    }
  }
}
