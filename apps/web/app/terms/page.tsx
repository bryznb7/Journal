import { connection } from "next/server";
import { TermsText } from "../../features/legal/terms-text";
import { PRODUCT_NAME } from "../../lib/brand";

export const metadata = { title: `Terms of Service – ${PRODUCT_NAME}` };

export default async function TermsPage() {
  await connection();
  return <TermsText env={process.env} />;
}
