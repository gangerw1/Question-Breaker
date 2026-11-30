package com.ttsx.quiz;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * 轻量只读 ContentProvider，用于 Android 7.0+ 通过 content:// URI 向系统安装器共享下载的更新 APK。
 * 仅限暴露应用内部 cache/updates/ 目录下的 *.apk 文件，不依赖 AndroidX。
 */
public class ApkFileProvider extends ContentProvider {

    public static final String AUTHORITY = "com.ttsx.quiz.updateprovider";
    private static final String MIME_APK = "application/vnd.android.package-archive";
    private static final String[] DEFAULT_COLS = {
            OpenableColumns.DISPLAY_NAME,
            OpenableColumns.SIZE
    };

    @Override
    public boolean onCreate() {
        return true;
    }

    private File resolveApkFile(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null) {
            throw new FileNotFoundException("Invalid context or uri");
        }
        String name = uri.getLastPathSegment();
        if (name == null || name.length() == 0
                || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0
                || "..".equals(name) || !name.endsWith(".apk")) {
            throw new FileNotFoundException("Unsupported file name");
        }

        File baseDir = new File(ctx.getCacheDir(), "updates");
        try {
            File canonicalBase = baseDir.getCanonicalFile();
            File target = new File(canonicalBase, name).getCanonicalFile();
            String basePath = canonicalBase.getPath();
            String targetPath = target.getPath();
            if (!targetPath.startsWith(basePath + File.separator)) {
                throw new FileNotFoundException("Path outside updates directory");
            }
            if (!target.isFile()) {
                throw new FileNotFoundException("APK file not found");
            }
            return target;
        } catch (IOException e) {
            throw new FileNotFoundException("Failed to resolve APK path");
        }
    }

    @Override
    public String getType(Uri uri) {
        return MIME_APK;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        File file;
        try {
            file = resolveApkFile(uri);
        } catch (FileNotFoundException e) {
            return new MatrixCursor(projection != null ? projection : DEFAULT_COLS);
        }

        String[] cols = (projection != null && projection.length > 0) ? projection : DEFAULT_COLS;
        String[] outCols = new String[cols.length];
        Object[] outVals = new Object[cols.length];
        int count = 0;

        for (int i = 0; i < cols.length; i++) {
            String col = cols[i];
            if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                outCols[count] = OpenableColumns.DISPLAY_NAME;
                outVals[count++] = file.getName();
            } else if (OpenableColumns.SIZE.equals(col)) {
                outCols[count] = OpenableColumns.SIZE;
                outVals[count++] = file.length();
            }
        }

        String[] finalCols = new String[count];
        Object[] finalVals = new Object[count];
        System.arraycopy(outCols, 0, finalCols, 0, count);
        System.arraycopy(outVals, 0, finalVals, 0, count);

        MatrixCursor cursor = new MatrixCursor(finalCols, 1);
        cursor.addRow(finalVals);
        return cursor;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode == null || !"r".equals(mode)) {
            throw new SecurityException("Read-only provider");
        }
        File file = resolveApkFile(uri);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }
}
