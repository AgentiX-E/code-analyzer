// The Groovy oracle: private methods the Groovy compiler's own AST never sees called.
//
// Story 10 asks every language the same question — an independent reader that shares no code with either the
// product or the reference tool. For Groovy that reader is the official compiler (`org.codehaus.groovy` 4.0.24):
// its `CompilationUnit` at the CONVERSION phase produces real `ModuleNode`/`ClassNode`/`MethodNode`/expression
// nodes without needing the project's dependencies, which a syntax-only question does not need either.
//
// The universe is private methods that are not constructors, not synthetic and not one of the Groovy runtime's
// named hooks (`methodMissing`, `propertyMissing`, `$static_methodMissing`, `$static_propertyMissing` — the runtime
// invokes them by name, so no call site exists to find).
//
// The question is generous about liveness, exactly like the Kotlin oracle: a method is dead when its name occurs
// in no call, method pointer, variable, property or attribute expression in the file, and — because Groovy reads
// `value` as a call to `getValue()` / `isValue()` — when the property name of an accessor is not referenced either.
// A name is referenced anywhere in the file counts, not only on `this`, so the dead set is a lower bound.
//
// Usage: java -cp <groovy jars> scripts/deadcode-oracle-groovy.java --root <package-directory>

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.codehaus.groovy.ast.ClassNode;
import org.codehaus.groovy.ast.CodeVisitorSupport;
import org.codehaus.groovy.ast.FieldNode;
import org.codehaus.groovy.ast.MethodNode;
import org.codehaus.groovy.ast.ModuleNode;
import org.codehaus.groovy.ast.expr.AttributeExpression;
import org.codehaus.groovy.ast.expr.ConstantExpression;
import org.codehaus.groovy.ast.expr.Expression;
import org.codehaus.groovy.ast.expr.FieldExpression;
import org.codehaus.groovy.ast.expr.MethodCallExpression;
import org.codehaus.groovy.ast.expr.MethodPointerExpression;
import org.codehaus.groovy.ast.expr.PropertyExpression;
import org.codehaus.groovy.ast.expr.StaticMethodCallExpression;
import org.codehaus.groovy.ast.expr.VariableExpression;
import org.codehaus.groovy.ast.stmt.Statement;
import org.codehaus.groovy.control.CompilationUnit;
import org.codehaus.groovy.control.Phases;
import org.codehaus.groovy.control.SourceUnit;

public final class deadcode_oracle_groovy {
    private static final Set<String> HOOKS = Set.of(
        "methodMissing", "propertyMissing", "$static_methodMissing", "$static_propertyMissing");

    private static final Pattern ACCESSOR = Pattern.compile("^(?:get|set|is)([A-Z][A-Za-z0-9_$]*)$");

    /** The property name a Groovy accessor reads or writes, or null when the method is not an accessor. */
    private static String accessorProperty(String name) {
        Matcher matcher = ACCESSOR.matcher(name);
        if (!matcher.matches()) return null;
        String tail = matcher.group(1);
        if (tail.length() >= 2 && Character.isUpperCase(tail.charAt(0)) && Character.isUpperCase(tail.charAt(1))) {
            return tail;
        }
        return Character.toLowerCase(tail.charAt(0)) + tail.substring(1);
    }

    /** Every name an expression can mention as a method, a property or a variable. */
    private static final class References extends CodeVisitorSupport {
        final Set<String> names = new HashSet<>();

        @Override
        public void visitMethodCallExpression(MethodCallExpression call) {
            String method = call.getMethodAsString();
            if (method != null) names.add(method);
            super.visitMethodCallExpression(call);
        }

        @Override
        public void visitStaticMethodCallExpression(StaticMethodCallExpression call) {
            if (call.getMethod() != null) names.add(call.getMethod());
            super.visitStaticMethodCallExpression(call);
        }

        @Override
        public void visitMethodPointerExpression(MethodPointerExpression expression) {
            Expression method = expression.getMethodName();
            if (method instanceof ConstantExpression && ((ConstantExpression) method).getValue() != null) {
                names.add(String.valueOf(((ConstantExpression) method).getValue()));
            }
            super.visitMethodPointerExpression(expression);
        }

        @Override
        public void visitVariableExpression(VariableExpression expression) {
            names.add(expression.getName());
            super.visitVariableExpression(expression);
        }

        @Override
        public void visitPropertyExpression(PropertyExpression expression) {
            String property = expression.getPropertyAsString();
            if (property != null) names.add(property);
            super.visitPropertyExpression(expression);
        }

        @Override
        public void visitAttributeExpression(AttributeExpression expression) {
            String property = expression.getPropertyAsString();
            if (property != null) names.add(property);
            super.visitAttributeExpression(expression);
        }

        @Override
        public void visitFieldExpression(FieldExpression expression) {
            names.add(expression.getFieldName());
            super.visitFieldExpression(expression);
        }
    }

    private static final class Entry {
        final String file;
        final int line;
        final String name;

        Entry(String file, int line, String name) {
            this.file = file;
            this.line = line;
            this.name = name;
        }
    }

    private static List<Path> groovyFiles(Path root) throws IOException {
        try (Stream<Path> walk = Files.walk(root)) {
            return walk
                .filter(Files::isRegularFile)
                .filter(path -> path.getFileName().toString().endsWith(".groovy"))
                .sorted(Comparator.comparing(Path::toString))
                .collect(Collectors.toList());
        }
    }

    private static String json(String value) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '\\': out.append("\\\\"); break;
                case '"': out.append("\\\""); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
                    else out.append(c);
            }
        }
        return out.append('"').toString();
    }

    private static String entries(List<Entry> entries) {
        StringBuilder out = new StringBuilder("[");
        for (int i = 0; i < entries.size(); i++) {
            Entry entry = entries.get(i);
            if (i > 0) out.append(',');
            out.append("{\"file\":").append(json(entry.file))
                .append(",\"line\":").append(entry.line)
                .append(",\"name\":").append(json(entry.name)).append('}');
        }
        return out.append(']').toString();
    }

    public static void main(String[] args) throws Exception {
        String rootArg = null;
        for (int i = 0; i < args.length - 1; i++) {
            if (args[i].equals("--root")) rootArg = args[i + 1];
        }
        if (rootArg == null) {
            System.err.println("usage: deadcode-oracle-groovy --root <package-directory>");
            System.exit(2);
        }
        Path root = Paths.get(rootArg).toAbsolutePath().normalize();
        List<Path> files = groovyFiles(root);

        List<Entry> universe = new ArrayList<>();
        List<Entry> dead = new ArrayList<>();
        int privateMethods = 0;

        for (Path file : files) {
            String relative = root.relativize(file).toString().replace(File.separatorChar, '/');
            CompilationUnit unit = new CompilationUnit();
            SourceUnit source = unit.addSource(file.toFile());
            unit.compile(Phases.CONVERSION);
            ModuleNode module = source.getAST();

            References references = new References();
            List<MethodNode> declared = new ArrayList<>();

            List<ClassNode> classes = new ArrayList<>();
            collectClasses(module.getClasses().iterator(), classes);
            for (ClassNode clazz : classes) {
                for (Statement statement : clazz.getObjectInitializerStatements()) {
                    statement.visit(references);
                }
                for (FieldNode field : clazz.getFields()) {
                    if (field.getInitialExpression() != null) field.getInitialExpression().visit(references);
                }
                for (MethodNode method : clazz.getMethods()) {
                    if (method.getCode() != null) method.getCode().visit(references);
                }
                for (MethodNode method : clazz.getMethods()) {
                    if (method.isConstructor() || method.isSynthetic()) continue;
                    if (!java.lang.reflect.Modifier.isPrivate(method.getModifiers())) continue;
                    if (HOOKS.contains(method.getName())) continue;
                    declared.add(method);
                }
            }

            for (MethodNode method : declared) {
                privateMethods++;
                Entry entry = new Entry(relative, method.getLineNumber(), method.getName());
                universe.add(entry);
                String property = accessorProperty(method.getName());
                boolean referenced = references.names.contains(method.getName())
                    || (property != null && references.names.contains(property));
                if (!referenced) dead.add(entry);
            }
        }

        StringBuilder out = new StringBuilder();
        out.append("{\"privateMethods\":").append(privateMethods)
            .append(",\"oracleDead\":").append(entries(dead))
            .append(",\"universe\":").append(entries(universe)).append("}\n");
        System.out.print(out);
    }

    /** Top-level classes and every nested class, each once. */
    private static void collectClasses(Iterator<? extends ClassNode> classes, List<ClassNode> seen) {
        while (classes.hasNext()) {
            ClassNode clazz = classes.next();
            if (!seen.add(clazz)) continue;
            collectClasses(clazz.getInnerClasses(), seen);
        }
    }
}
