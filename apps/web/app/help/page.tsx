import { connection } from "next/server";
import { HelpText } from "../../features/help/help-text";
import { PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";

export const metadata = { title: `Help – ${PRODUCT_NAME}` };

export default async function HelpPage() {
  await connection();
  return <HelpText email={contactEmail(process.env.NOWMENT_CONTACT_EMAIL)} />;
}
