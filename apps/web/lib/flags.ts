import { connection } from "next/server";
import registry from "./flags.json";

export type FlagName = keyof typeof registry;

export function enabledFlags(value: string | undefined, registry: Record<string, { on: boolean }>): Set<string> {
  const listed = (value ?? "").split(",").map((name) => name.trim()).filter((name) => Object.hasOwn(registry, name));
  return new Set([...Object.keys(registry).filter((name) => registry[name].on), ...listed]);
}

export async function flagOn(name: FlagName): Promise<boolean> {
  await connection();
  return enabledFlags(process.env.DAYBOOK_FLAGS, registry).has(name);
}
