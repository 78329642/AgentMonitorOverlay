import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { GITHUB_REPO, releaseVersion } from "../packages/updates/src/github-releases.ts";
import { studio } from "./amo-tools.mjs";

// A single ordered sequence across both channels, independent of the publisher's machine or clock.
export function androidCode(version) {
  if (!releaseVersion(version)) throw new Error("Android 版本号请填写 X.Y.Z。");
  const [major, minor, patch] = version.split(".").map(Number);
  if (major > 2099 || minor > 999 || patch > 999) throw new Error("Android 版本号三段的上限分别为 2099、999、999。");
  return major * 1000000 + minor * 1000 + patch;
}

export function androidEnvironment(env = process.env, file = join(studio, ".data/android-sdk.json")) {
  const key = resolve(studio, env.AMO_ANDROID_KEYSTORE || "release/direct/local-debug.keystore");
  const config = (!env.ANDROID_HOME || !env.JAVA_HOME) && existsSync(file) ? JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : {};
  const sdk = env.ANDROID_HOME || config.sdk || join(env.LOCALAPPDATA ?? "", "Android", "Sdk");
  const jdk = env.JAVA_HOME || config.jdk;
  const missing = [];
  if (!statSync(key, { throwIfNoEntry: false })?.isFile()) missing.push("请找回原签名文件 release/direct/local-debug.keystore，或用 AMO_ANDROID_KEYSTORE 指定其路径");
  if (!jdk || !existsSync(join(jdk, "bin", "javac.exe"))) missing.push("请将 JAVA_HOME 指向 JDK 17 或更高版本");
  if (!existsSync(join(sdk, "platforms", "android-36", "android.jar")) || !existsSync(join(sdk, "build-tools", "36.0.0", "apksigner.bat"))) missing.push("请将 ANDROID_HOME 指向含 Android 36 和 Build Tools 36.0.0 的 SDK");
  if (missing.length) throw new Error(missing.join("。") + "。");
  return { key, sdk, jdk };
}

export function androidManifest(xml, version) {
  const code = androidCode(version);
  const previous = xml.match(/android:versionName="([^"]+)"/)?.[1];
  const previousCode = Number(xml.match(/android:versionCode="(\d+)"/)?.[1]);
  if (!(code > previousCode && code > androidCode(previous))) throw new Error("请使用高于源码基准版 " + previous + " 的 Android 版本号。");
  return xml.replace(/android:versionName="[^"]+"/, 'android:versionName="' + version + '"')
    .replace(/android:versionCode="\d+"/, 'android:versionCode="' + code + '"');
}

export function androidAssets({ cwd, version, repository, output, run, signing }) {
  const code = androidCode(version);
  const root = join(cwd, "android-direct");
  const manifest = join(root, "AndroidManifest.xml");
  writeFileSync(manifest, androidManifest(readFileSync(manifest, "utf8"), version));
  const source = join(root, "src/dev/amo/studio/direct/GithubUpdates.java");
  const java = readFileSync(source, "utf8");
  if (!java.includes(GITHUB_REPO)) throw new Error("未找到 Android 更新仓库配置。");
  writeFileSync(source, java.replaceAll(GITHUB_REPO, repository));
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", "android-direct/build.ps1", "-ReleaseKey", signing.key, "-Sdk", signing.sdk, "-Jdk", signing.jdk], { cwd, shell: false });
  const companion = join(cwd, "release/direct/companion");
  const apk = join(output, "Studio-Remote-" + version + ".apk");
  const json = join(output, "android.json");
  copyFileSync(join(companion, "Studio.apk"), apk);
  copyFileSync(join(companion, "android.json"), json);
  const meta = JSON.parse(readFileSync(json, "utf8"));
  if (meta.versionName !== version || meta.versionCode !== code || meta.sha256 !== createHash("sha256").update(readFileSync(apk)).digest("hex")) throw new Error("Android 安装包与发布清单不一致。");
  return [apk, json];
}
