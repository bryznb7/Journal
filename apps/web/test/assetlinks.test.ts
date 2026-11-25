import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assetLinks } from "../lib/assetlinks";

const FP = "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5";

test("asset links name the Play package and its signing fingerprints", () => {
  assert.deepEqual(assetLinks({ DAYBOOK_ANDROID_PACKAGE: " app.dearo.twa ", DAYBOOK_ANDROID_CERT_SHA256: `${FP.toLowerCase()}, ${FP}` }), [{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: "app.dearo.twa", sha256_cert_fingerprints: [FP] }
  }]);
  const second = FP.replace(/^14/, "15");
  assert.deepEqual(assetLinks({ DAYBOOK_ANDROID_PACKAGE: "app.dearo.twa", DAYBOOK_ANDROID_CERT_SHA256: `${FP},${second}` })?.[0].target.sha256_cert_fingerprints, [FP, second]);
});

test("unset or invalid settings publish nothing", () => {
  for (const env of [
    {},
    { DAYBOOK_ANDROID_PACKAGE: "app.dearo.twa" },
    { DAYBOOK_ANDROID_CERT_SHA256: FP },
    { DAYBOOK_ANDROID_PACKAGE: "dearo", DAYBOOK_ANDROID_CERT_SHA256: FP },
    { DAYBOOK_ANDROID_PACKAGE: "app.1dearo", DAYBOOK_ANDROID_CERT_SHA256: FP },
    { DAYBOOK_ANDROID_PACKAGE: "app.dearo.twa", DAYBOOK_ANDROID_CERT_SHA256: FP.slice(3) },
    { DAYBOOK_ANDROID_PACKAGE: "app.dearo.twa", DAYBOOK_ANDROID_CERT_SHA256: FP.replace(/:/g, "") },
    { DAYBOOK_ANDROID_PACKAGE: "app.dearo.twa\"}", DAYBOOK_ANDROID_CERT_SHA256: FP },
  ]) assert.equal(assetLinks(env), null, JSON.stringify(env));
});

test("the route reads the settings per request and answers 404 without them", () => {
  const route = readFileSync(new URL("../app/.well-known/assetlinks.json/route.ts", import.meta.url), "utf8");
  assert.match(route, /await connection\(\);/);
  assert.match(route, /assetLinks\(process\.env\)/);
  assert.match(route, /status: 404/);
  const compose = readFileSync(new URL("../../../deploy/compose.yaml", import.meta.url), "utf8");
  const web = compose.slice(compose.indexOf("\n  web:"), compose.indexOf("\n  proxy:"));
  for (const name of ["DAYBOOK_ANDROID_PACKAGE", "DAYBOOK_ANDROID_CERT_SHA256"]) {
    assert.ok(web.includes(`${name}: \${${name}:-}`), `${name} reaches the web service`);
    assert.ok(readFileSync(new URL("../../../deploy/.env.example", import.meta.url), "utf8").includes(`${name}=`), `${name} in .env.example`);
  }
});
