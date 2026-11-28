import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cp, mkdir, mkdtemp, readFile, readdir, writeFile} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const stage = resolve(process.argv[2] ?? root);
const {version} = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const platform = process.env.ATLAS_ANDROID_PLATFORM_JAR || (sdk && join(sdk, "platforms/android-36/android.jar"));
const tools = process.env.ATLAS_ANDROID_BUILD_TOOLS || (sdk && join(sdk, "build-tools/36.0.0"));
const keystore = process.env.ATLAS_ANDROID_KEYSTORE;
const alias = process.env.ATLAS_ANDROID_KEY_ALIAS || "finance-atlas";
assert.ok(platform && tools, "Configure Android SDK platform 36 and build tools 36.0.0.");
assert.ok(keystore && process.env.ATLAS_ANDROID_STORE_PASSWORD, "Configure the Android release signing key and password.");

const suffix = process.platform === "win32" ? ".exe" : "";
const java = name => process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", name + suffix) : name + suffix;
const tool = name => join(tools, name + suffix);
function run(program, args) {
  const result = spawnSync(program, args, {stdio:"inherit"});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${program} exited with ${result.status}`);
}

const exportConfig = JSON.parse(await readFile(join(stage, "firebase.release.json"), "utf8"));
assert.ok(!exportConfig.hosting.site, "Build an offline web export before packaging Android.");
const cssPolicy = exportConfig.hosting.headers.flatMap(item => item.headers).find(header => header.key === "Content-Security-Policy").value;
const csp = cssPolicy.replace(" https://apis.google.com", "").replace(/connect-src [^;]+/, "connect-src 'self'") + "; frame-src 'none'";
assert.match(csp, /'sha256-/);
const base = join(root, "artifacts", "atlas-eval");
await mkdir(base, {recursive:true});
const work = await mkdtemp(join(base, "android-build-"));
const assets = join(work, "assets");
await cp(join(stage, "out"), join(assets, "web"), {recursive:true, filter:path => {
  const name = path.slice(join(stage,"out").length).replaceAll("\\","/");
  return !/^\/(?:android|connect)(?:\/|$)/.test(name) && !name.endsWith(".apk");
}});
await writeFile(join(assets, "policy.txt"), csp);
const drawable = join(work, "res", "drawable");
await mkdir(drawable, {recursive:true});
await cp(join(root, "src-tauri", "icons", "128x128.png"), join(drawable, "atlas_icon.png"));

const source = join(root, "android", "src");
const sources = (await readdir(source, {recursive:true})).filter(name => name.endsWith(".java")).map(name => join(source, name));
const classes = join(work, "classes");
await mkdir(classes);
run(java("javac"), ["--release", "8", "-encoding", "UTF-8", "-classpath", platform, "-d", classes, ...sources]);
const compiled = (await readdir(classes, {recursive:true})).filter(name => name.endsWith(".class")).map(name => join(classes, name));
run(java("java"), ["-cp", join(tools, "lib/d8.jar"), "com.android.tools.r8.D8", "--lib", platform, "--min-api", "26", "--output", work, ...compiled]);
const resourceZip = join(work, "resources.zip");
run(tool("aapt2"), ["compile", "--dir", dirname(drawable), "-o", resourceZip]);

const template = await readFile(join(root, "android", "AndroidManifest.xml"), "utf8");
const marker = "<!-- The inbox build inserts READ_SMS here. -->";
for (const inbox of [false,true]) {
  const file = "finance-atlas-android" + (inbox ? "-inbox" : "") + "-" + version;
  const manifest = join(work, file + ".xml");
  await writeFile(manifest, inbox ? template.replace('package="app.financeatlas.mobile"', 'package="app.financeatlas.mobile.inbox"')
    .replace('android:label="Finance Atlas"', 'android:label="Finance Atlas Inbox"')
    .replace(marker, '<uses-permission android:name="android.permission.READ_SMS" /><uses-feature android:name="android.hardware.telephony" android:required="false" />') : template);
  const unsigned = join(work, file + "-unsigned.apk"), aligned = join(work, file + "-aligned.apk"), apk = join(work, file + ".apk");
  const versionCode = process.env.ATLAS_ANDROID_VERSION_CODE || version.split(".").reduce((number, component) => number * 100 + Number(component), 0).toString();
  run(tool("aapt2"), ["link", "-I", platform, "--manifest", manifest, "--min-sdk-version", "26", "--target-sdk-version", "36",
    "--version-code", versionCode, "--version-name", version, "-o", unsigned, resourceZip]);
  // jar writes portable ZIP paths. Windows aapt2 may put backslashes in asset entries.
  run(java("jar"), ["--update", "--file", unsigned, "-C", work, "assets", "-C", work, "classes.dex"]);
  const entries = spawnSync(java("jar"), ["--list", "--file", unsigned], {encoding:"utf8"});
  assert.equal(entries.status, 0);
  assert.ok(entries.stdout.split(/\r?\n/).includes("assets/web/index.html"), "APK is missing the WebView entry point.");
  assert.ok(!entries.stdout.includes("\\"), "APK requires portable ZIP paths.");
  run(tool("zipalign"), ["-f", "-p", "4", unsigned, aligned]);
  const sign = args => run(java("java"), ["-jar", join(tools, "lib/apksigner.jar"), ...args]);
  sign(["sign", "--ks", keystore, "--ks-key-alias", alias, "--ks-pass", "env:ATLAS_ANDROID_STORE_PASSWORD", "--out", apk, aligned]);
  sign(["verify", "--verbose", "--print-certs", apk]);
  run(tool("aapt2"), ["dump", "permissions", apk]);
  console.log(apk);
}
