import { AGE_RULE, PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";
import { legalShown, legalValues } from "../../lib/legal";
import { LegalPage } from "./legal-page";

// Owner values render only as React text, through legalShown.
export function TermsText({ env }: { env: { [name: string]: string | undefined } }) {
  const values = legalValues(env);
  const shown = legalShown(values);
  return <LegalPage title="Terms of Service" email={contactEmail(env.DAYBOOK_CONTACT_EMAIL)} effective={shown.effectiveDate} draft={values.status === "draft"}>
    <h2>Using the service</h2>
    <p>{PRODUCT_NAME} is a free personal journal run by {shown.operator}, an individual. By using it you agree to these terms.</p>
    <p>How your data is handled is explained in the <a href="/privacy">Privacy Policy</a>.</p>
    <h2>Age</h2>
    <p>To create an account you confirm: “{AGE_RULE}”</p>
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
    <h2>App stores</h2>
    <p>If you installed {PRODUCT_NAME} from an app store, Apple’s standard EULA also applies.</p>
    <h2>Governing law</h2>
    <p>These terms are governed by {shown.governingLaw}.</p>
    <h2>Changes to these terms</h2>
    <p>When these terms change, the date on this page changes. Material changes are announced on this page and, where practical, by email.</p>
  </LegalPage>;
}
