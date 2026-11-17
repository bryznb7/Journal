import { connection } from "next/server";
import { PrivacyText } from "../../features/legal/privacy-text";
import { PRODUCT_NAME } from "../../lib/brand";

export const metadata = { title: `Privacy Policy – ${PRODUCT_NAME}` };

// connection() makes the page dynamic, so the legal and contact settings are read from the environment on every request.
export default async function PrivacyPage() {
  await connection();
  return <PrivacyText env={process.env} />;
}
