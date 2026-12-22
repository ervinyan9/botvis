const { AndroidConfig, withAndroidManifest, withMainActivity } = require("expo/config-plugins");

const OPEN_FILE_INTENT_MARKER = "botvis-open-file-intent-filter";

/**
 * Common file MIME types supported via Android "Open with" (ACTION_VIEW).
 * Intentionally excludes pure image/video/audio wildcards so Botvis does not
 * hijack Gallery or media player taps; those remain available via Share (ACTION_SEND).
 */
const COMMON_OPEN_FILE_MIME_TYPES = [
  // Archives & diagnostic bundles
  "application/zip",
  "application/x-zip-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  // Documents & Office
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Text, logs, code, structured data, and unknown-extension files (e.g. WeChat fallback)
  "text/*",
  "application/json",
  "application/xml",
  "application/javascript",
  "application/sql",
  "application/octet-stream",
];

const OPEN_FILE_METHODS = `
  // Converts ACTION_VIEW file intents ("Open with") into ACTION_SEND so expo-sharing's
  // existing intake pipeline handles them uniformly; added by withAndroidOpenFileIntent.
  private fun resolveOpenFileMimeType(intent: Intent, uri: Uri): String {
    val explicit = intent.type?.trim()?.takeIf { it.isNotEmpty() && it != "*/*" }
    if (explicit != null) {
      return explicit
    }
    val resolved = runCatching { contentResolver.getType(uri) }
      .getOrNull()
      ?.trim()
      ?.takeIf { it.isNotEmpty() && it != "*/*" }
    if (resolved != null) {
      return resolved
    }
    val ext = MimeTypeMap.getFileExtensionFromUrl(uri.toString())
      ?.lowercase()
      ?.takeIf { it.isNotEmpty() }
      ?: uri.lastPathSegment
        ?.substringAfterLast('.', "")
        ?.lowercase()
        ?.takeIf { it.isNotEmpty() }
    if (ext != null) {
      MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)?.let { return it }
      when (ext) {
        "zip" -> return "application/zip"
        "gz", "gzip", "tgz" -> return "application/gzip"
        "tar" -> return "application/x-tar"
        "7z" -> return "application/x-7z-compressed"
        "rar" -> return "application/vnd.rar"
        "pdf" -> return "application/pdf"
        "json" -> return "application/json"
        "xml" -> return "application/xml"
        "md", "markdown" -> return "text/markdown"
        "csv" -> return "text/csv"
        "log", "txt", "yaml", "yml", "toml", "ini", "env", "sh", "sql" -> return "text/plain"
      }
    }
    return "application/octet-stream"
  }

  private fun normalizeIncomingFileViewIntent(incoming: Intent?): Intent? {
    if (incoming == null || incoming.action != Intent.ACTION_VIEW) {
      return incoming
    }
    val uri = incoming.data ?: return incoming
    val scheme = uri.scheme?.lowercase()
    if (scheme != "content" && scheme != "file") {
      return incoming
    }
    return Intent(Intent.ACTION_SEND).apply {
      type = resolveOpenFileMimeType(incoming, uri)
      putExtra(Intent.EXTRA_STREAM, uri)
      clipData = incoming.clipData ?: ClipData.newRawUri(null, uri)
      addFlags(incoming.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
  }

  override fun onNewIntent(intent: Intent) {
    val normalized = normalizeIncomingFileViewIntent(intent) ?: intent
    super.onNewIntent(normalized)
  }
`;

const OPEN_FILE_ON_CREATE_CALL = `
    normalizeIncomingFileViewIntent(intent)?.let { if (it !== intent) setIntent(it) }`;

function insertAfter(contents, anchor, insertion, description) {
  const index = contents.indexOf(anchor);
  if (index === -1) {
    throw new Error(
      `withAndroidOpenFileIntent: could not find ${description} in MainActivity — the Expo template changed; update the plugin anchors.`,
    );
  }
  const end = index + anchor.length;
  return contents.slice(0, end) + insertion + contents.slice(end);
}

function buildOpenFileIntentFilter() {
  return {
    $: {
      "android:autoVerify": "false",
      [OPEN_FILE_INTENT_MARKER]: "true",
    },
    action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
    category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
    data: [
      { $: { "android:scheme": "content" } },
      { $: { "android:scheme": "file" } },
      ...COMMON_OPEN_FILE_MIME_TYPES.map((mimeType) => ({
        $: { "android:mimeType": mimeType },
      })),
    ],
  };
}

module.exports = function withAndroidOpenFileIntent(config) {
  config = withAndroidManifest(config, (nextConfig) => {
    const mainActivity = AndroidConfig.Manifest.getMainActivityOrThrow(nextConfig.modResults);
    const filters = mainActivity["intent-filter"] ?? [];
    const filtered = filters.filter((filter) => filter.$?.[OPEN_FILE_INTENT_MARKER] !== "true");
    filtered.push(buildOpenFileIntentFilter());
    mainActivity["intent-filter"] = filtered;
    return nextConfig;
  });

  return withMainActivity(config, (nextConfig) => {
    let contents = nextConfig.modResults.contents;
    if (nextConfig.modResults.language !== "kt") {
      throw new Error("withAndroidOpenFileIntent: MainActivity must be Kotlin.");
    }

    if (!contents.includes("normalizeIncomingFileViewIntent")) {
      const importsToAdd = [
        "import android.content.ClipData",
        "import android.content.Intent",
        "import android.net.Uri",
        "import android.webkit.MimeTypeMap",
      ].filter((line) => !contents.includes(line));

      if (importsToAdd.length > 0) {
        contents = insertAfter(
          contents,
          "import android.os.Bundle",
          `\n${importsToAdd.join("\n")}`,
          "the android.os.Bundle import",
        );
      }

      contents = insertAfter(
        contents,
        "class MainActivity : ReactActivity() {",
        OPEN_FILE_METHODS,
        "the MainActivity class declaration",
      );
    }

    contents = contents.replace(
      /override fun onCreate\(savedInstanceState: Bundle\?\) \{[\s\S]*?\n  \}/,
      (onCreate) =>
        onCreate.replace(
          /\n[ \t]*normalizeIncomingFileViewIntent\(intent\)\?\.let \{ if \(it !== intent\) setIntent\(it\) \}/g,
          "",
        ),
    );
    contents = insertAfter(
      contents,
      "override fun onCreate(savedInstanceState: Bundle?) {",
      OPEN_FILE_ON_CREATE_CALL,
      "the onCreate declaration",
    );

    nextConfig.modResults.contents = contents;
    return nextConfig;
  });
};

module.exports.COMMON_OPEN_FILE_MIME_TYPES = COMMON_OPEN_FILE_MIME_TYPES;
