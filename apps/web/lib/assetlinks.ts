// Digital Asset Links for the Google Play app (a Trusted Web Activity): served at /.well-known/assetlinks.json so
// Android opens Dearo full screen, without a browser bar, inside the app with this package name and signing key.
// DAYBOOK_ANDROID_PACKAGE is the app id (e.g. app.dearo.twa); DAYBOOK_ANDROID_CERT_SHA256 is one or more
// comma-separated SHA-256 signing-certificate fingerprints, as the App signing page in Play Console shows them (AA:BB:…, 32 pairs).

export type AssetStatement = {
  relation: string[];
  target: { namespace: "android_app"; package_name: string; sha256_cert_fingerprints: string[] };
};

const PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

// Null when either value is unset or invalid, so the route answers 404 instead of publishing a wrong link.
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
