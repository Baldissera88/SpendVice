package dk.baldissera.spendvice;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Writes and reads backups in a folder the user picked. The permission to that folder is
 * the only one: every document is addressed through it, and only the app's own backup
 * files are read, replaced or deleted there.
 */
@CapacitorPlugin(name = "SpendBackup")
public class BackupPlugin extends Plugin {

    private static final String PREFS = "spendvice_backup";
    private static final String KEY_TREE = "tree";
    private static final int ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final int MAX_BYTES = 20 * 1024 * 1024;
    private static final String MIME = "application/json";
    // As in www/js/backup-auto.js.
    private static final Pattern NAME =
        Pattern.compile("SpendVice-backup-\\d{4}-\\d{2}-\\d{2}(?: \\(\\d+\\)|-\\d+)?\\.json");

    // Folders in the cloud can be slow: not on the main thread, nor on the one all plugins share.
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    /** Each new activity makes a new plugin: the thread of the old one must not stay behind. */
    @Override
    protected void handleOnDestroy() {
        // Work already handed over is still done.
        io.shutdown();
    }

    private static final class Failure extends Exception {
        final String code;

        Failure(String code) {
            super(code);
            this.code = code;
        }
    }

    private interface Job {
        JSObject run() throws Exception;
    }

    private void run(PluginCall call, Job job) {
        // A result that arrives as the activity is going away: its page is gone too.
        if (io.isShutdown()) return;
        io.execute(() -> {
            try {
                call.resolve(job.run());
            } catch (Failure failure) {
                call.reject(failure.code, failure.code);
            } catch (SecurityException revoked) {
                call.reject("NO_ACCESS", "NO_ACCESS");
            } catch (Exception | OutOfMemoryError error) {
                // Providers throw all sorts of things for a folder that is gone. No content is logged.
                call.reject("FAILED", "FAILED");
            }
        });
    }

    // ---------- The folder ----------

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static Uri storedTree(Context context) {
        String value = prefs(context).getString(KEY_TREE, null);
        return value == null ? null : Uri.parse(value);
    }

    private static boolean granted(Context context, Uri tree) {
        for (UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) {
            if (permission.getUri().equals(tree) && permission.isReadPermission() && permission.isWritePermission()) {
                return true;
            }
        }
        return false;
    }

    private static void release(Context context, Uri tree) {
        if (tree == null) return;
        try {
            context.getContentResolver().releasePersistableUriPermission(tree, ACCESS);
        } catch (SecurityException alreadyGone) {
            // Nothing to release.
        }
    }

    private static Uri document(Uri tree, String documentId) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, documentId);
    }

    private static Uri root(Uri tree) {
        return document(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    /** The name and type of a document, or null when it is gone. */
    private String[] describe(Uri uri) {
        String[] columns = {Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE};
        try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) return null;
            return new String[] {cursor.getString(0), cursor.getString(1)};
        } catch (Exception gone) {
            return null;
        }
    }

    /** The picked folder, when it still exists and may still be written to. */
    private Uri folderUri() throws Failure {
        Uri tree = storedTree(getContext());
        if (tree == null) throw new Failure("NO_FOLDER");
        String[] found = granted(getContext(), tree) ? describe(root(tree)) : null;
        if (found == null || !Document.MIME_TYPE_DIR.equals(found[1])) throw new Failure("NO_ACCESS");
        return tree;
    }

    private String folderName(Uri tree) {
        String[] found = describe(root(tree));
        if (found != null && found[0] != null && !found[0].isEmpty()) return shorten(found[0]);
        String id = DocumentsContract.getTreeDocumentId(tree);
        return shorten(id.substring(Math.max(id.lastIndexOf('/'), id.lastIndexOf(':')) + 1));
    }

    private static String shorten(String name) {
        return name.length() > 100 ? name.substring(0, 100) : name;
    }

    @PluginMethod
    public void folder(PluginCall call) {
        run(call, () -> {
            Uri tree = storedTree(getContext());
            JSObject result = new JSObject();
            boolean ok = false;
            if (tree != null) {
                try {
                    folderUri();
                    ok = true;
                } catch (Failure gone) {
                    ok = false;
                }
            }
            result.put("name", tree == null ? JSObject.NULL : folderName(tree));
            result.put("ok", ok);
            return result;
        });
    }

    @PluginMethod
    public void chooseFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(call, intent, "folderPicked");
        } catch (Exception noPicker) {
            call.reject("FAILED", "FAILED");
        }
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri tree = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || tree == null) {
            cancelled(call);
            return;
        }
        run(call, () -> {
            Context context = getContext();
            context.getContentResolver().takePersistableUriPermission(tree, ACCESS);
            Uri before = storedTree(context);
            if (before != null && !before.equals(tree)) release(context, before);
            prefs(context).edit().putString(KEY_TREE, tree.toString()).commit();
            JSObject answer = new JSObject();
            answer.put("name", folderName(tree));
            return answer;
        });
    }

    @PluginMethod
    public void forget(PluginCall call) {
        run(call, () -> {
            clear(getContext());
            return new JSObject();
        });
    }

    // ---------- Files in the folder ----------

    private static final class Entry {
        String id;
        String name;
        long size;
        long modified;
    }

    private List<Entry> backups(Uri tree) throws Exception {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String[] columns = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED,
        };
        List<Entry> found = new ArrayList<>();
        try (Cursor cursor = getContext().getContentResolver().query(children, columns, null, null, null)) {
            if (cursor == null) throw new Failure("NO_ACCESS");
            while (cursor.moveToNext()) {
                String name = cursor.getString(1);
                if (name == null || !NAME.matcher(name).matches()) continue;
                Entry entry = new Entry();
                entry.id = cursor.getString(0);
                entry.name = name;
                entry.size = cursor.getLong(2);
                entry.modified = cursor.getLong(3);
                found.add(entry);
            }
        }
        return found;
    }

    /** The file with this id, only if it is one of the backups in the folder. */
    private Entry backup(Uri tree, String id) throws Exception {
        for (Entry entry : backups(tree)) {
            if (entry.id.equals(id)) return entry;
        }
        return null;
    }

    @PluginMethod
    public void list(PluginCall call) {
        run(call, () -> {
            JSArray files = new JSArray();
            for (Entry entry : backups(folderUri())) {
                JSObject file = new JSObject();
                file.put("id", entry.id);
                file.put("name", entry.name);
                file.put("size", entry.size);
                file.put("modified", entry.modified);
                files.put(file);
            }
            JSObject result = new JSObject();
            result.put("files", files);
            return result;
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        run(call, () -> {
            String name = call.getString("name");
            String data = call.getString("data");
            if (name == null || data == null || !NAME.matcher(name).matches()) throw new Failure("FAILED");
            byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > MAX_BYTES) throw new Failure("TOO_LARGE");
            Uri tree = folderUri();
            ContentResolver resolver = getContext().getContentResolver();
            // A new file first: the old one is only removed once this one is complete.
            Uri created = DocumentsContract.createDocument(resolver, root(tree), MIME, name);
            if (created == null) throw new Failure("FAILED");
            try (OutputStream out = resolver.openOutputStream(created, "w")) {
                if (out == null) throw new Failure("FAILED");
                out.write(bytes);
                out.flush();
            } catch (Exception error) {
                delete(created);
                throw error;
            }
            String replace = call.getString("replace");
            Entry old = replace == null ? null : backup(tree, replace);
            if (old != null && !old.id.equals(DocumentsContract.getDocumentId(created))) {
                delete(document(tree, old.id));
                // Android added " (1)" while the old file was there. Not every folder can rename.
                String[] now = describe(created);
                if (now != null && !name.equals(now[0])) {
                    try {
                        Uri renamed = DocumentsContract.renameDocument(resolver, created, name);
                        if (renamed != null) created = renamed;
                    } catch (Exception unsupported) {
                        // It keeps the name it got.
                    }
                }
            }
            String[] written = describe(created);
            JSObject result = new JSObject();
            result.put("id", DocumentsContract.getDocumentId(created));
            result.put("name", written != null && written[0] != null && NAME.matcher(written[0]).matches() ? written[0] : name);
            return result;
        });
    }

    private void delete(Uri uri) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), uri);
        } catch (Exception gone) {
            // Already deleted, or the folder does not allow it.
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        run(call, () -> {
            Uri tree = folderUri();
            Entry entry = backup(tree, call.getString("id", ""));
            if (entry == null) throw new Failure("FAILED");
            JSObject result = new JSObject();
            result.put("data", readText(document(tree, entry.id)));
            return result;
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        run(call, () -> {
            Uri tree = folderUri();
            Entry entry = backup(tree, call.getString("id", ""));
            if (entry != null) delete(document(tree, entry.id));
            return new JSObject();
        });
    }

    // ---------- A file picked for restoring ----------

    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Backup files arrive from mail and cloud apps with all kinds of types.
        intent.setType("*/*");
        try {
            startActivityForResult(call, intent, "filePicked");
        } catch (Exception noPicker) {
            call.reject("FAILED", "FAILED");
        }
    }

    @ActivityCallback
    private void filePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            cancelled(call);
            return;
        }
        run(call, () -> {
            String name = "";
            String[] columns = {OpenableColumns.DISPLAY_NAME};
            try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
                if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) name = shorten(cursor.getString(0));
            }
            JSObject answer = new JSObject();
            answer.put("name", name);
            answer.put("data", readText(uri));
            return answer;
        });
    }

    private String readText(Uri uri) throws IOException, Failure {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            if (in == null) throw new Failure("FAILED");
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            for (int n = in.read(buffer); n != -1; n = in.read(buffer)) {
                // The size a provider reports can not be trusted, so it is counted here.
                if (bytes.size() + n > MAX_BYTES) throw new Failure("TOO_LARGE");
                bytes.write(buffer, 0, n);
            }
            return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void cancelled(PluginCall call) {
        JSObject result = new JSObject();
        result.put("cancelled", true);
        call.resolve(result);
    }

    /** Part of "delete all data": forgets everything this feature has stored. */
    static void clear(Context context) {
        release(context, storedTree(context));
        prefs(context).edit().clear().commit();
    }
}
