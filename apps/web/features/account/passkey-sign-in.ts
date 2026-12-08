"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useClientValue } from "../../components/use-client-value";
import { conditionalAvailable, fromServer, passkeyMessage, passkeySupport, PASSKEY_RENEW_MS, signInWithPasskey, whenSeen } from "../../lib/passkeys";

const AFTER_A_CHOICE = ["passkey_failed", "passkey_expired", "email_unverified"];

export function usePasskeySignIn(button: RefObject<HTMLButtonElement | null>, onSignedIn: () => void, onProblem: (message: string) => void) {
  const ready = useClientValue(() => passkeySupport(window) === "ready", false);
  const [pending, setPending] = useState(false);
  const [round, setRound] = useState(0);
  const handlers = useRef({ onSignedIn, onProblem });
  const watching = useRef<AbortController | null>(null);
  useLayoutEffect(() => { handlers.current = { onSignedIn, onProblem }; });

  useEffect(() => {
    if (!ready || pending) return;
    const controller = new AbortController();
    let stopRenew = () => {};
    watching.current = controller;
    const watch = async () => {
      if (!(await conditionalAvailable(window)) || controller.signal.aborted) return;
      stopRenew = whenSeen(() => setRound((value) => value + 1), PASSKEY_RENEW_MS);
      try {
        await signInWithPasskey("conditional", controller.signal);
        handlers.current.onSignedIn();
      } catch (problem) {
        if (controller.signal.aborted || !fromServer(problem) || !AFTER_A_CHOICE.includes(problem.code ?? "")) return;
        stopRenew();
        handlers.current.onProblem(passkeyMessage(problem, "sign-in"));
        setRound((value) => value + 1);
      }
    };
    const stopStart = whenSeen(() => void watch(), 0);
    return () => {
      stopStart();
      stopRenew();
      controller.abort();
      if (watching.current === controller) watching.current = null;
    };
  }, [ready, pending, round]);

  async function signIn() {
    watching.current?.abort();
    setPending(true);
    try {
      await signInWithPasskey(undefined, new AbortController().signal);
      handlers.current.onSignedIn();
    } catch (problem) {
      const message = passkeyMessage(problem, "sign-in");
      flushSync(() => setPending(false));
      if (message) handlers.current.onProblem(message);
      button.current?.focus();
    }
  }

  return { ready, pending, signIn };
}
