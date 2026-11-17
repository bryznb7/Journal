import { connection } from "next/server";
import { HelpText } from "../../features/help/help-text";
import { PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";

export const metadata = { title: `Help – ${PRODUCT_NAME}` };

// connection() makes the page dynamic, so the contact address is read from the environment on every request.
export default async function HelpPage() {
  await connection();
  return <HelpText email={contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)} />;
}
