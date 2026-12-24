import { test as base, type Browser } from "@playwright/test";

const withoutPasskeyAutofill = () => {
  if (window.PublicKeyCredential) Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", { value: async () => false });
};

export const test = base.extend<object, { browser: Browser }>({
  browser: [async ({ browser }, provide) => {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
      const context = await newContext(options);
      await context.addInitScript(withoutPasskeyAutofill);
      return context;
    };
    await provide(browser);
    browser.newContext = newContext;
  }, { scope: "worker" }]
});
