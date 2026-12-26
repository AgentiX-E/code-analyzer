// A third reader of "is this private function used anywhere", for the dead-code measurement on Kotlin.
//
// **The product's reachability pass and detekt's UnusedPrivateMember answer the same question and share nothing
// with this file**: this one parses the corpus with the official Kotlin compiler's own PSI (`KtPsiFactory`, from
// kotlin-compiler-embeddable) and asks one mechanical question of each private function — **does its name occur as
// a reference anywhere in the corpus other than where it is declared**. A call, a property or type reference, a
// callable reference (`::name`) and a word inside a string template all count as an occurrence, because any of them
// could be the reference a static tool did not model.
//
// **The universe is private functions on purpose.** A public function may be the API; a private one has no consumer
// outside its file or class, so the corpus is the world and the question is decidable. Local functions, anonymous
// functions (which have no name) and constructors are not in the universe. `UnusedPrivateMember` asks exactly this
// question of this universe, which is why the oracle can arbitrate both sides.
//
// Usage:  java --class-path <kotlin-compiler-embeddable + kotlin-stdlib + coroutines> \
//           scripts/deadcode-oracle-kotlin.java --root <package dir> [--out report.json]
//
// The compiler jars are only needed by the oracle, never by the product; the workflow pins them beside PMD.

import org.jetbrains.kotlin.com.intellij.openapi.Disposable;
import org.jetbrains.kotlin.com.intellij.openapi.util.Disposer;
import org.jetbrains.kotlin.cli.jvm.compiler.EnvironmentConfigFiles;
import org.jetbrains.kotlin.cli.jvm.compiler.KotlinCoreEnvironment;
import org.jetbrains.kotlin.config.CompilerConfiguration;
import org.jetbrains.kotlin.lexer.KtTokens;
import org.jetbrains.kotlin.psi.KtFile;
import org.jetbrains.kotlin.psi.KtNamedFunction;
import org.jetbrains.kotlin.psi.KtPsiFactory;
import org.jetbrains.kotlin.psi.KtStringTemplateExpression;
import org.jetbrains.kotlin.psi.KtSimpleNameExpression;
import org.jetbrains.kotlin.com.intellij.psi.PsiElement;
import org.jetbrains.kotlin.com.intellij.psi.PsiRecursiveElementWalkingVisitor;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

public final class DeadcodeOracleKotlin {
  private static final Pattern WORD = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*");

  private record Definition(String file, long line, String name) {}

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
          .filter((path) -> path.getFileName().toString().endsWith(".kt"))
          .sorted()
          .forEach(sources::add);
    }

    Disposable disposable = Disposer.newDisposable();
    try {
      KotlinCoreEnvironment environment =
          KotlinCoreEnvironment.createForProduction(
              disposable, new CompilerConfiguration(), EnvironmentConfigFiles.JVM_CONFIG_FILES);
      KtPsiFactory factory = new KtPsiFactory(environment.getProject(), false);

      Map<String, Integer> counts = new LinkedHashMap<>();
      List<Definition> found = new ArrayList<>();
      for (Path source : sources) {
        String text = Files.readString(source, StandardCharsets.UTF_8);
        String relative = root.relativize(source).toString().replace('\\', '/');
        KtFile file = factory.createFile(relative, text);
        int[] lineStarts = lineStarts(text);

        file.accept(
            new PsiRecursiveElementWalkingVisitor() {
              @Override
              public void visitElement(PsiElement element) {
                if (element instanceof KtNamedFunction function) {
                  String name = function.getName();
                  // **A local function is not in the universe**: the question is about a member or top-level helper,
                  // whose only possible callers are elsewhere in the corpus.
                  if (name != null
                      && function.hasModifier(KtTokens.PRIVATE_KEYWORD)
                      && !function.isLocal()) {
                    int offset = function.getTextOffset();
                    int line = lineOf(lineStarts, offset);
                    found.add(new Definition(relative, line, name));
                  }
                } else if (element instanceof KtSimpleNameExpression expression) {
                  String name = expression.getReferencedName();
                  if (!name.isEmpty()) counts.merge(name, 1, Integer::sum);
                } else if (element instanceof KtStringTemplateExpression template) {
                  Matcher words = WORD.matcher(template.getText());
                  while (words.find()) counts.merge(words.group(), 1, Integer::sum);
                }
                super.visitElement(element);
              }
            });
      }

      found.sort(
          Comparator.comparing(Definition::file)
              .thenComparingLong(Definition::line)
              .thenComparing(Definition::name));
      List<Definition> dead = new ArrayList<>();
      for (Definition definition : found) {
        if (counts.getOrDefault(definition.name(), 0) == 0) dead.add(definition);
      }

      StringBuilder json = new StringBuilder();
      json.append("{\n");
      json.append("  \"corpus\": ").append(escape(root.toString())).append(",\n");
      json.append("  \"files\": ").append(sources.size()).append(",\n");
      json.append("  \"privateFunctions\": ").append(found.size()).append(",\n");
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
            dead.size() + " private functions nothing in the corpus names -> " + outArgument);
      } else {
        System.out.print(json);
      }
    } finally {
      Disposer.dispose(disposable);
    }
  }

  private static int[] lineStarts(String text) {
    List<Integer> starts = new ArrayList<>();
    starts.add(0);
    for (int index = 0; index < text.length(); index++) {
      if (text.charAt(index) == '\n') starts.add(index + 1);
    }
    int[] result = new int[starts.size()];
    for (int index = 0; index < starts.size(); index++) result[index] = starts.get(index);
    return result;
  }

  private static int lineOf(int[] starts, int offset) {
    int low = 0;
    int high = starts.length - 1;
    while (low < high) {
      int mid = (low + high + 1) >>> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  }
}
