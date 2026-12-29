import { connection } from "next/server";
import { DeleteAccountText } from "../../features/help/delete-account-text";
import { PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";

export const metadata = { title: `Delete your account – ${PRODUCT_NAME}` };

export default async function DeleteAccountPage() {
  await connection();
  return <DeleteAccountText email={contactEmail(process.env.NOWMENT_CONTACT_EMAIL)} />;
}
