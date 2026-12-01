export type AssetStatement = {
  relation: string[];
  target: { namespace: "android_app"; package_name: string; sha256_cert_fingerprints: string[] };
};

const PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function assetLinks(env: Record<string, string | undefined>): AssetStatement[] | null {
  const packageName = (env.DAYBOOK_ANDROID_PACKAGE ?? "").trim();
  const fingerprints = (env.DAYBOOK_ANDROID_CERT_SHA256 ?? "").split(",").map((value) => value.trim().toUpperCase()).filter(Boolean);
  if (packageName.length > 150 || !PACKAGE.test(packageName)) return null;
  if (fingerprints.length === 0 || fingerprints.length > 5 || !fingerprints.every((value) => FINGERPRINT.test(value))) return null;
  return [{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: packageName, sha256_cert_fingerprints: [...new Set(fingerprints)] }
  }];
}
