import { connection } from "next/server";
import { TermsText } from "../../features/legal/terms-text";
import { PRODUCT_NAME } from "../../lib/brand";

export const metadata = { title: `Terms of Service – ${PRODUCT_NAME}` };

// connection() makes the page dynamic, so the legal and contact settings are read from the environment on every request.
export default async function TermsPage() {
  await connection();
  return <TermsText env={process.env} />;
}
