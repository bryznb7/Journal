import { connection } from "next/server";
import { LegalPage } from "../../features/legal/legal-page";
import { PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";

export const metadata = { title: `Terms of Service – ${PRODUCT_NAME}` };

// connection() makes the page dynamic, so the contact address is read from the environment on every request.
export default async function TermsPage() {
  await connection();
  return <LegalPage title="Terms of Service" email={contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)}>
    <h2>Using the service</h2>
    <p>{PRODUCT_NAME} is a free personal journal run by an individual. By using it you agree to these terms.</p>
    <p>How your data is handled is explained in the <a href="/privacy">Privacy Policy</a>.</p>
    <h2>Your account</h2>
    <p>Give an accurate email address and keep your password safe. You are responsible for what happens on your account.</p>
    <h2>Your content</h2>
    <p>You own what you write. The operator only stores and processes it to run the service.</p>
    <h2>Acceptable use</h2>
    <ul>
      <li>Do not use the service for illegal content.</li>
      <li>Do not attack or overload the service.</li>
      <li>Do not try to access anyone else’s account.</li>
    </ul>
    <h2>Availability and changes</h2>
    <p>The service may change or stop. Export your data regularly so you always have your own copy.</p>
    <h2>No warranty</h2>
    <p>The service is provided as is. As far as the law allows, the operator’s liability for any loss from using it is limited.</p>
    <h2>Ending your account</h2>
    <p>You can delete your account at any time. The operator may close accounts that break these terms.</p>
    <h2>Changes to these terms</h2>
    <p>When these terms change, the date above changes.</p>
  </LegalPage>;
}
