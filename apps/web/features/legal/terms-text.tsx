import { AGE_RULE, AGE_RULE_IN_FULL, PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";
import { legalValues } from "../../lib/legal";
import { LegalPage } from "./legal-page";

export function TermsText({ env }: { env: { [name: string]: string | undefined } }) {
  const legal = legalValues(env);
  return <LegalPage title="Terms of Service" email={contactEmail(env.NOWMENT_CONTACT_EMAIL)} effective={legal.effectiveDate}>
    <h2>1. Agreement</h2>
    <p>{PRODUCT_NAME} is a free personal journal run by {legal.operator}, an individual. By using it you agree to these terms. If you do not agree, do not use the service. In these terms “the operator”, “we” and “us” mean {legal.operator}.</p>
    <p>How your data is handled is explained in the <a href="/privacy">Privacy Policy</a>, which forms part of these terms.</p>
    <h2>2. Age</h2>
    <p>To create an account you confirm: “{AGE_RULE}” This means: {AGE_RULE_IN_FULL}</p>
    <h2>3. Your account</h2>
    <p>Give an accurate email address and keep your password safe. You are responsible for what happens on your account.</p>
    <p>Tell us at the contact address below if you believe someone else has used your account.</p>
    <h2>4. Encryption and your recovery key</h2>
    <p>Your journal is encrypted in your browser with a key that only your password or your recovery key can unlock. The operator cannot unlock it for you. Keep your recovery key somewhere safe: if you lose both your password and your recovery key, your journal cannot be recovered.</p>
    <h2>5. Your content</h2>
    <p>You own what you write. The operator only stores and processes it to run the service.</p>
    <p>You give the operator only the permission needed to store, back up and send your content back to you while you use the service. That permission ends when your content is deleted.</p>
    <h2>6. Acceptable use</h2>
    <ul>
      <li>Do not use the service for illegal content.</li>
      <li>Do not attack or overload the service.</li>
      <li>Do not try to access anyone else’s account.</li>
      <li>Do not create accounts by automated means or try to get around the bot check or other limits.</li>
    </ul>
    <h2>7. Availability and changes</h2>
    <p>The service may change or stop. Export your data regularly so you always have your own copy.</p>
    <p>The service is free of charge.</p>
    <h2>8. Ending your account</h2>
    <p>You can delete your account at any time. The operator may close accounts that break these terms.</p>
    <p>Deleting your account deletes your data as described in the Privacy Policy.</p>
    <h2>9. No warranty</h2>
    <p>The service is provided as is. As far as the law allows, the operator’s liability for any loss from using it is limited.</p>
    <p>As far as the law allows, the operator is not liable for indirect or consequential loss, or for lost content. Nothing in these terms limits liability that the law does not allow to be limited.</p>
    <h2>10. App stores</h2>
    <p>If you installed {PRODUCT_NAME} from an app store, Apple’s standard EULA also applies.</p>
    <h2>11. Governing law</h2>
    <p>These terms are governed by {legal.governingLaw}. If you use the service as a consumer, you also keep the protection that the mandatory law of your country of residence gives you.</p>
    <h2>12. Changes to these terms</h2>
    <p>When these terms change, the date on this page changes. Material changes are announced on this page and, where practical, by email.</p>
    <h2>13. General</h2>
    <p>If any part of these terms cannot be enforced, the rest still applies. These terms and the Privacy Policy are the whole agreement between you and the operator about the service.</p>
  </LegalPage>;
}
