import { connection } from "next/server";
import { DeleteAccountText } from "../../features/help/delete-account-text";
import { PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";

export const metadata = { title: `Delete your account – ${PRODUCT_NAME}` };

// connection() makes the page dynamic, so the contact address is read from the environment on every request.
export default async function DeleteAccountPage() {
  await connection();
  return <DeleteAccountText email={contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)} />;
}
