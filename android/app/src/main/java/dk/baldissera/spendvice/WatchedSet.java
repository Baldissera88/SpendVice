package dk.baldissera.spendvice;

import java.util.HashSet;
import java.util.Set;

/**
 * The picked apps, held in memory. The listener asks for every notification of every app on the
 * phone, so the answer must not cost a lock, a copy or a read. Plain Java, tested without Android.
 */
final class WatchedSet {

    interface Source {
        Set<String> load();
    }

    // Never changed once it is here: forget() drops it and the next question loads a new one.
    private volatile Set<String> held;

    boolean contains(String pkg, Source source) {
        Set<String> set = held;
        if (set == null) {
            synchronized (this) {
                set = held;
                if (set == null) held = set = new HashSet<>(source.load());
            }
        }
        return set.contains(pkg);
    }

    /** Call after the stored choice has changed. */
    synchronized void forget() {
        held = null;
    }
}
