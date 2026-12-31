import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

/** The plain Java parts of the listener's storage. In the app's package: they are not public. */
public class RunNativeTests {

    private static int checks;

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        watched();
        lines();
        System.out.println(checks + " native storage checks passed");
    }

    private static void watched() throws Exception {
        Set<String> stored = new HashSet<>();
        stored.add("dk.eksempel.bank");
        AtomicInteger loads = new AtomicInteger();
        Class<?> type = Class.forName("dk.baldissera.spendvice.WatchedSet");
        Class<?> source = Class.forName("dk.baldissera.spendvice.WatchedSet$Source");
        Object load = java.lang.reflect.Proxy.newProxyInstance(source.getClassLoader(), new Class<?>[] {source},
            (proxy, method, a) -> {
                loads.incrementAndGet();
                return stored;
            });
        var make = type.getDeclaredConstructor();
        make.setAccessible(true);
        Object set = make.newInstance();
        var contains = type.getDeclaredMethod("contains", String.class, source);
        var forget = type.getDeclaredMethod("forget");
        contains.setAccessible(true);
        forget.setAccessible(true);

        check((boolean) contains.invoke(set, "dk.eksempel.bank", load), "a picked app");
        for (int i = 0; i < 1000; i++) check(!(boolean) contains.invoke(set, "dk.eksempel.spil", load), "another app");
        check(loads.get() == 1, "the choice is read once, not per notification");

        stored.add("dk.eksempel.spil");
        check(!(boolean) contains.invoke(set, "dk.eksempel.spil", load), "held as a copy until told");
        forget.invoke(set);
        check((boolean) contains.invoke(set, "dk.eksempel.spil", load), "a changed choice is read again");
        check(loads.get() == 2, "and once");
        stored.clear();
        forget.invoke(set);
        check(!(boolean) contains.invoke(set, "dk.eksempel.bank", load), "nothing picked after delete all data");
    }

    private static void lines() throws Exception {
        var append = Class.forName("dk.baldissera.spendvice.LineFile")
            .getDeclaredMethod("append", File.class, String.class);
        append.setAccessible(true);
        File file = File.createTempFile("spendvice", ".jsonl");
        try {
            file.delete();
            append.invoke(null, file, "{\"shop\":\"Caf\u00e9 Eksempel\"}");
            append.invoke(null, file, "{\"n\":2}");
            check(read(file).equals("{\"shop\":\"Caf\u00e9 Eksempel\"}\n{\"n\":2}\n"), "two lines, as before");

            // A crash in the middle of a write.
            Files.write(file.toPath(), "{\"n\":1}\n{\"n\":".getBytes(StandardCharsets.UTF_8));
            append.invoke(null, file, "{\"n\":3}");
            List<String> all = Files.readAllLines(file.toPath(), StandardCharsets.UTF_8);
            check(all.size() == 3 && all.get(2).equals("{\"n\":3}"), "the new line stands on its own");

            Files.write(file.toPath(), new byte[0]);
            append.invoke(null, file, "a");
            check(read(file).equals("a\n"), "an empty file gets no blank line");
        } finally {
            file.delete();
        }
    }

    private static String read(File file) throws Exception {
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }
}
